---- MODULE SdlBuildTypeSystem ----
EXTENDS SdlBuild

\* @ref LLP 0007#schema-model
\* Spec §3.1, §3.3 and §3.4.1. Field order and roots in packages/schema/src/build.ts.

LOCAL Oracle == INSTANCE TypeSystem

AsOracleField(f) ==
  [name |-> f.name, description |-> <<>>, args |-> <<>>, type |-> f.type,
   deprecated |-> <<>>]

AsOracleType(d) ==
  Oracle!TypeDef("OBJECT", d.name, <<>>, [i \in DOMAIN d.fields |-> AsOracleField(d.fields[i])],
                 <<>>, <<>>, <<>>, <<>>, FALSE, <<>>, {})

AsOracleExtension(name, kind, fields, operations) ==
  [name |-> name, kind |-> kind, fields |-> [i \in DOMAIN fields |-> AsOracleField(fields[i])],
   interfaces |-> <<>>, members |-> <<>>, values |-> <<>>, inputFields |-> <<>>,
   operations |-> operations, oneOf |-> FALSE, directives |-> {}]

OracleDocument ==
  LET typeExtensions ==
        [i \in DOMAIN extensions |->
          AsOracleExtension(extensions[i].name, "OBJECT", extensions[i].fields, <<>>)]
      schemaExtension == AsOracleExtension("", "SCHEMA", <<>>, <<explicitMutation>>)
  IN [description |-> <<>>,
      types |-> [i \in DOMAIN definitions |-> AsOracleType(definitions[i])],
      directives |-> <<>>, schemaDef |-> explicitSchema,
      operations |-> IF explicitSchema THEN <<explicitQuery>> ELSE <<>>,
      extensions |-> IF explicitSchema THEN Append(typeExtensions, schemaExtension) ELSE typeExtensions]

\* @ref LLP 0023#schema-publication
OrderedFieldsAgreeWithTypeSystem ==
  LET extended == Oracle!Extended(OracleDocument)
  IN \A name \in names :
       table[name].ready =>
         LET fields == Oracle!TypeNamed(extended, name).fields
         IN table[name].fields = [i \in DOMAIN fields |-> [name |-> fields[i].name, type |-> fields[i].type]]

\* @ref LLP 0023#schema-publication
RootsAgreeWithTypeSystem ==
  published =>
    LET extended == Oracle!Extended(OracleDocument)
    IN /\ explicitSchema => roots = extended.operations
       /\ \A op \in {"query", "mutation", "subscription"} :
            LET matching == SelectSeq(roots, LAMBDA r : r.operation = op)
            IN [i \in DOMAIN matching |-> matching[i].type] = Oracle!RootTypeName(extended, op)
====
