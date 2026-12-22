---- MODULE SdlBuildExtensions ----
EXTENDS Integers, Sequences, FiniteSets, TLC

\* LLP 0007 and LLP 0012. Spec §3.1, §3.3, §3.5–3.10, §3.13 and §4.
\* packages/schema/src/build.ts, validate.ts and validation-directives.ts.
\* Compare every partition of an edit sequence with the authored document.
LOCAL O == INSTANCE TypeSystem
CONSTANT Scenario

Field(n) ==
  [name |-> n, description |-> <<>>, args |-> <<>>, type |-> O!Ref("Int", <<>>), deprecated |-> <<>>]
Input(n, t, wrappers) == O!BuiltinArg(n, O!Ref(t, wrappers), <<>>)
Value(n) == [name |-> n, description |-> <<>>, deprecated |-> <<>>]
Type(k, n) == O!TypeDef(k, n, <<>>, <<>>, <<>>, <<>>, <<>>, <<>>, FALSE, <<>>, {})
Object(n) == [Type("OBJECT", n) EXCEPT !.fields = <<Field("x")>>]
Directive(n, args, location) ==
  [name |-> n, description |-> <<>>, args |-> args, repeatable |-> FALSE,
   locations |-> <<location>>, deprecated |-> <<>>, directives |-> {}]
Use(n, location, site, index, args) ==
  [name |-> n, location |-> location, site |-> site, extension |-> index, args |-> args]
Extension(k, n) ==
  [kind |-> k, name |-> n, fields |-> <<>>, interfaces |-> <<>>, members |-> <<>>,
   values |-> <<>>, inputFields |-> <<>>, operations |-> <<>>, oneOf |-> FALSE, directives |-> {}]
Edit(defs, exts, uses) == [types |-> defs, extensions |-> exts, uses |-> uses]
Define(t) == Edit(<<t>>, <<>>, <<>>)
Extend(x) == Edit(<<>>, <<x>>, <<>>)
Add(n, fields) == Extend([Extension("OBJECT", n) EXCEPT !.fields = fields])
Apply(x, use) == Edit(<<>>, <<[x EXCEPT !.directives = {use.name}]>>, <<use>>)
Link(n, d, i) == Apply(Extension("DIRECTIVE", n), Use(d, "DIRECTIVE_DEFINITION", <<"DIRECTIVE", n>>, i, <<>>))

Query == Object("Query")
Enum == [Type("ENUM", "E") EXCEPT !.values = <<Value("A")>>]
ExtraTypes ==
  CASE Scenario = "interface" ->
         <<[Type("INTERFACE", "I") EXCEPT !.fields = <<Field("x")>>],
           [Object("P") EXCEPT !.interfaces = <<"I">>]>>
    [] Scenario = "input" -> <<[Type("INPUT_OBJECT", "I") EXCEPT !.inputFields = <<Input("x", "Int", <<>>)>>]>>
    [] Scenario = "scalar" -> <<Type("SCALAR", "S")>>
    [] Scenario = "enum" -> <<Enum>>
    [] Scenario \in {"ordered", "reserved"} -> <<Enum, [Type("UNION", "U") EXCEPT !.members = <<"Query">>]>>
    [] OTHER -> <<>>
Directives ==
  CASE Scenario = "cycle" -> <<Directive("d", <<>>, "DIRECTIVE_DEFINITION"),
                                Directive("e", <<>>, "DIRECTIVE_DEFINITION")>>
    [] Scenario = "enum" -> <<Directive("d", <<Input("a", "E", <<>>)>>, "ENUM_VALUE")>>
    [] Scenario = "scalar" -> <<Directive("d", <<Input("a", "S", <<>>)>>, "SCALAR")>>
    [] Scenario = "input" -> <<Directive("d", <<Input("a", "I", <<>>)>>, "FIELD_DEFINITION")>>
    [] OTHER -> <<>>
Base ==
  [description |-> <<>>, schemaDef |-> Scenario = "explicit",
   operations |-> IF Scenario = "explicit" THEN <<[operation |-> "query", type |-> "Query"]>> ELSE <<>>,
   types |-> <<IF Scenario = "input" THEN [Query EXCEPT !.directives = {"d"}] ELSE Query>> \o ExtraTypes,
   directives |-> Directives, extensions |-> <<>>,
   uses |-> IF Scenario = "input" THEN
     <<Use("d", "FIELD_DEFINITION", <<"ELEMENT", 1>>, 0, <<[name |-> "a", value |-> O!EmptyMap]>>)>>
     ELSE <<>>]

Y == Add("Query", <<Field("y")>>)
Z == Add("Query", <<Field("z")>>)
Missing == Add("Missing", <<Field("f")>>)
B == [Extension("ENUM", "E") EXCEPT !.values = <<Value("B")>>]
Edits ==
  CASE Scenario = "ordered" -> <<Y, Extend(B), Z, Define(Object("P")),
                                  Extend([Extension("UNION", "U") EXCEPT !.members = <<"P">>])>>
    [] Scenario = "collision" -> <<Y, Y, Add("Query", <<Field("z"), Field("z")>>)>>
    [] Scenario = "history" -> <<Missing, Y>>
    [] Scenario = "repair" -> <<Missing, Y, Define(Object("Missing")), Z>>
    [] Scenario \in {"implicit", "explicit"} -> <<Define(Object("Mutation"))>>
    [] Scenario = "interface" -> <<Extend([Extension("INTERFACE", "I") EXCEPT !.fields = <<Field("y")>>])>>
    [] Scenario = "input" -> <<Extend([Extension("INPUT_OBJECT", "I") EXCEPT
                                  !.inputFields = <<Input("y", "Int", <<"nonNull">>)>>])>>
    [] Scenario = "enum" -> <<Apply(B, Use("d", "ENUM_VALUE", <<"ELEMENT", 1>>, 1, <<>>))>>
    [] Scenario = "scalar" -> <<Apply(Extension("SCALAR", "S"), Use("d", "SCALAR", <<"SCALAR", "S">>, 1, <<>>))>>
    [] Scenario = "cycle" -> <<Link("d", "e", 1), Link("e", "d", 2)>>
    [] Scenario = "reserved" ->
         <<Edit(<<>>, <<[Extension("OBJECT", "Query") EXCEPT !.fields = <<Field("__bad")>>],
                        [Extension("ENUM", "E") EXCEPT !.values = <<Value("__bad")>>],
                        [Extension("UNION", "U") EXCEPT !.members = <<"E">>]>>, <<>>)>>

\* The reference starts at Base for every prefix. Only this side sees past
\* edits directly. The candidate retains effective records and failed facts.
Batch(a, b) ==
  LET edits == SubSeq(Edits, a, b)
  IN Edit(O!ConcatAll([i \in DOMAIN edits |-> edits[i].types]),
          O!ConcatAll([i \in DOMAIN edits |-> edits[i].extensions]),
          O!ConcatAll([i \in DOMAIN edits |-> edits[i].uses]))
Document(b) ==
  LET all == Batch(1, b)
  IN [Base EXCEPT !.types = @ \o all.types, !.uses = @ \o all.uses, !.extensions = all.extensions]

VARIABLES native, pos, graph, pending, collisions, errors, proved, local, expectedLocal, mutation
vars == <<native, pos, graph, pending, collisions, errors, proved, local, expectedLocal, mutation>>
Init ==
  /\ native \in BOOLEAN /\ pos = 0 /\ graph = Base /\ pending = <<>> /\ collisions = {}
  /\ errors = {} /\ proved = native /\ local = FALSE /\ expectedLocal = FALSE /\ mutation = <<>>

\* Reserve the batch first. Each extension sees the preceding additions to
\* its owner. Only unresolved type extensions need another application.
RECURSIVE Overlay(_, _, _, _)
Overlay(g, xs, missing, bad) ==
  IF xs = <<>> THEN [graph |-> g, pending |-> missing, collisions |-> bad]
  ELSE LET x == Head(xs)
           previous == [g EXCEPT !.extensions = <<x>>]
           issues == {r \in {"EXTENSION_ITEMS_NEW", "EXTENSION_ITEMS_UNIQUE"} : O!Violated(previous, r)}
           merged == [g EXCEPT !.types = [i \in DOMAIN g.types |->
                       IF O!Extends(x, g.types[i]) THEN O!Merge(g.types[i], x) ELSE g.types[i]]]
       IN IF x.kind = "DIRECTIVE" THEN Overlay([g EXCEPT !.extensions = Append(@, x)], Tail(xs), missing, bad)
          ELSE IF ~O!ExtensionTargetIsDefined(g, x) THEN Overlay(g, Tail(xs), Append(missing, x), bad)
          ELSE Overlay(merged, Tail(xs), missing, bad \cup issues)

Eligible(g, batch) ==
  /\ proved /\ batch.uses = <<>>
  /\ \A i \in DOMAIN batch.types : batch.types[i].name \notin {"Query", "Mutation", "Subscription"}
  /\ \A i \in DOMAIN batch.extensions :
       LET x == batch.extensions[i]
       IN x.kind \in {"OBJECT", "ENUM", "UNION"} /\ O!ExtendsItsKind(g, x)

\* The only definition rules at risk in these plain edits. Check the entire
\* changed owner. Full validation includes untouched owners.
LocalErrors(g, batch) ==
  LET changed == O!Range(O!NamesOf(batch.extensions)) \cup O!Range(O!NamesOf(batch.types))
  IN (IF \E t \in O!Objects(g) : t.name \in changed /\ ~O!FieldNamesAreNotReserved(t)
      THEN {"FIELD_NAME_RESERVED"} ELSE {})
     \cup (IF \E t \in O!Unions(g) : t.name \in changed /\ ~O!MembersAreObjects(g, t)
           THEN {"UNION_MEMBERS_OBJECTS"} ELSE {})
     \cup (IF \E t \in O!Enums(g) : t.name \in changed /\ ~O!ValueNamesAreNotReserved(t)
           THEN {"ENUM_VALUE_NAME_RESERVED"} ELSE {})

Advance(b) ==
  LET batch == Batch(pos + 1, b)
      reserved == [graph EXCEPT !.types = @ \o batch.types, !.uses = @ \o batch.uses]
      result == Overlay(reserved, pending \o batch.extensions, <<>>, collisions)
      g == result.graph
      fast == Eligible(reserved, batch)
      checks == IF fast THEN LocalErrors(g, batch) ELSE O!Verdict(g)
      invalid == result.collisions \cup checks \cup
                 (IF result.pending = <<>> THEN {} ELSE {"EXTENSION_TARGET_DEFINED"})
  IN /\ pos' = b /\ graph' = g /\ pending' = result.pending /\ collisions' = result.collisions
     /\ local' = fast
     /\ expectedLocal' = (proved /\ (Scenario \in {"ordered", "collision", "reserved"} \/
                                      (Scenario = "repair" /\ b >= 3)))
     /\ errors' = invalid /\ proved' = (native /\ invalid = {})
     /\ mutation' = IF ~g.schemaDef /\ "Mutation" \in O!Range(O!NamesOf(g.types))
                    THEN <<"Mutation">> ELSE <<>>
     /\ UNCHANGED native

Next == (\E b \in (pos + 1)..Len(Edits) : Advance(b)) \/ (pos = Len(Edits) /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars

\* @ref LLP 0023#schema-extension-batches
RouteAgrees == local = expectedLocal
\* @ref LLP 0023#schema-extension-batches
MembersAgree == graph.types = O!Extended(Document(pos)).types
\* @ref LLP 0023#schema-extension-batches
RootsAgree == mutation = O!RootTypeName(O!Extended(Document(pos)), "mutation")
\* @ref LLP 0023#schema-extension-batches
VerdictAgrees == errors = O!Verdict(Document(pos))
\* @ref LLP 0023#schema-extension-batches
ProofAgrees == proved = (native /\ errors = {})
====
