# GraphQL specification: section index (working draft and September 2026)

gqqql tracks the [working draft](https://spec.graphql.org/draft/). The
[September 2026 edition](https://spec.graphql.org/September2026/) is the
published-edition reference (decided 2026-11-27). The links below point to
the edition. On 2026-11-27 the draft (`graphql/graphql-spec@bfcc722`) has
the same 347 section ids and numbering, so `Spec §N.N` means the same
section in both.

Draft differences from the edition on 2026-11-27 (both small, so both on by
default):

- [#1253](https://github.com/graphql/graphql-spec/pull/1253) "Define
  'unwrapped type'": an editorial definition in §3.4.1 Wrapping Types, used
  by §5.3.3 leaf field selections. No behaviour change.
- [#1252](https://github.com/graphql/graphql-spec/pull/1252): fixes a
  list-variable counter-example that used an undefined field. No behaviour
  change.

Regenerate this list from `https://spec.graphql.org/draft/` when updating.
LLPs cite sections as `Spec §N.N` (for example `Spec §6.4.4`); this file resolves those to links.
Generated on 2026-11-27 from the published HTML (section ids and `secid` attributes). Regenerate rather than hand-edit.

| § | Title | Link |
|---|---|---|
| 1 | Overview | [sec-Overview](https://spec.graphql.org/September2026/#sec-Overview) |
| 2 | Language | [sec-Language](https://spec.graphql.org/September2026/#sec-Language) |
| 2.1 | &nbsp;&nbsp;Source Text | [sec-Language.Source-Text](https://spec.graphql.org/September2026/#sec-Language.Source-Text) |
| 2.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;White Space | [sec-White-Space](https://spec.graphql.org/September2026/#sec-White-Space) |
| 2.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;Line Terminators | [sec-Line-Terminators](https://spec.graphql.org/September2026/#sec-Line-Terminators) |
| 2.1.3 | &nbsp;&nbsp;&nbsp;&nbsp;Comments | [sec-Comments](https://spec.graphql.org/September2026/#sec-Comments) |
| 2.1.4 | &nbsp;&nbsp;&nbsp;&nbsp;Insignificant Commas | [sec-Insignificant-Commas](https://spec.graphql.org/September2026/#sec-Insignificant-Commas) |
| 2.1.5 | &nbsp;&nbsp;&nbsp;&nbsp;Lexical Tokens | [sec-Language.Source-Text.Lexical-Tokens](https://spec.graphql.org/September2026/#sec-Language.Source-Text.Lexical-Tokens) |
| 2.1.6 | &nbsp;&nbsp;&nbsp;&nbsp;Ignored Tokens | [sec-Language.Source-Text.Ignored-Tokens](https://spec.graphql.org/September2026/#sec-Language.Source-Text.Ignored-Tokens) |
| 2.1.7 | &nbsp;&nbsp;&nbsp;&nbsp;Punctuators | [sec-Punctuators](https://spec.graphql.org/September2026/#sec-Punctuators) |
| 2.1.8 | &nbsp;&nbsp;&nbsp;&nbsp;Names | [sec-Names](https://spec.graphql.org/September2026/#sec-Names) |
| 2.2 | &nbsp;&nbsp;Descriptions | [sec-Descriptions](https://spec.graphql.org/September2026/#sec-Descriptions) |
| 2.3 | &nbsp;&nbsp;Document | [sec-Document](https://spec.graphql.org/September2026/#sec-Document) |
| 2.4 | &nbsp;&nbsp;Operations | [sec-Language.Operations](https://spec.graphql.org/September2026/#sec-Language.Operations) |
| 2.5 | &nbsp;&nbsp;Selection Sets | [sec-Selection-Sets](https://spec.graphql.org/September2026/#sec-Selection-Sets) |
| 2.6 | &nbsp;&nbsp;Fields | [sec-Language.Fields](https://spec.graphql.org/September2026/#sec-Language.Fields) |
| 2.7 | &nbsp;&nbsp;Arguments | [sec-Language.Arguments](https://spec.graphql.org/September2026/#sec-Language.Arguments) |
| 2.8 | &nbsp;&nbsp;Field Alias | [sec-Field-Alias](https://spec.graphql.org/September2026/#sec-Field-Alias) |
| 2.9 | &nbsp;&nbsp;Fragments | [sec-Language.Fragments](https://spec.graphql.org/September2026/#sec-Language.Fragments) |
| 2.9.1 | &nbsp;&nbsp;&nbsp;&nbsp;Type Conditions | [sec-Type-Conditions](https://spec.graphql.org/September2026/#sec-Type-Conditions) |
| 2.9.2 | &nbsp;&nbsp;&nbsp;&nbsp;Inline Fragments | [sec-Inline-Fragments](https://spec.graphql.org/September2026/#sec-Inline-Fragments) |
| 2.10 | &nbsp;&nbsp;Input Values | [sec-Input-Values](https://spec.graphql.org/September2026/#sec-Input-Values) |
| 2.10.1 | &nbsp;&nbsp;&nbsp;&nbsp;Int Value | [sec-Int-Value](https://spec.graphql.org/September2026/#sec-Int-Value) |
| 2.10.2 | &nbsp;&nbsp;&nbsp;&nbsp;Float Value | [sec-Float-Value](https://spec.graphql.org/September2026/#sec-Float-Value) |
| 2.10.3 | &nbsp;&nbsp;&nbsp;&nbsp;Boolean Value | [sec-Boolean-Value](https://spec.graphql.org/September2026/#sec-Boolean-Value) |
| 2.10.4 | &nbsp;&nbsp;&nbsp;&nbsp;String Value | [sec-String-Value](https://spec.graphql.org/September2026/#sec-String-Value) |
| 2.10.5 | &nbsp;&nbsp;&nbsp;&nbsp;Null Value | [sec-Null-Value](https://spec.graphql.org/September2026/#sec-Null-Value) |
| 2.10.6 | &nbsp;&nbsp;&nbsp;&nbsp;Enum Value | [sec-Enum-Value](https://spec.graphql.org/September2026/#sec-Enum-Value) |
| 2.10.7 | &nbsp;&nbsp;&nbsp;&nbsp;List Value | [sec-List-Value](https://spec.graphql.org/September2026/#sec-List-Value) |
| 2.10.8 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Values | [sec-Input-Object-Values](https://spec.graphql.org/September2026/#sec-Input-Object-Values) |
| 2.11 | &nbsp;&nbsp;Variables | [sec-Language.Variables](https://spec.graphql.org/September2026/#sec-Language.Variables) |
| 2.12 | &nbsp;&nbsp;Type References | [sec-Type-References](https://spec.graphql.org/September2026/#sec-Type-References) |
| 2.13 | &nbsp;&nbsp;Directives | [sec-Language.Directives](https://spec.graphql.org/September2026/#sec-Language.Directives) |
| 2.14 | &nbsp;&nbsp;Schema Coordinates | [sec-Schema-Coordinates](https://spec.graphql.org/September2026/#sec-Schema-Coordinates) |
| 3 | Type System | [sec-Type-System](https://spec.graphql.org/September2026/#sec-Type-System) |
| 3.1 | &nbsp;&nbsp;Type System Extensions | [sec-Type-System-Extensions](https://spec.graphql.org/September2026/#sec-Type-System-Extensions) |
| 3.2 | &nbsp;&nbsp;Type System Descriptions | [sec-Type-System-Descriptions](https://spec.graphql.org/September2026/#sec-Type-System-Descriptions) |
| 3.3 | &nbsp;&nbsp;Schema | [sec-Schema](https://spec.graphql.org/September2026/#sec-Schema) |
| 3.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Root Operation Types | [sec-Root-Operation-Types](https://spec.graphql.org/September2026/#sec-Root-Operation-Types) |
| 3.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;Schema Extension | [sec-Schema-Extension](https://spec.graphql.org/September2026/#sec-Schema-Extension) |
| 3.4 | &nbsp;&nbsp;Types | [sec-Types](https://spec.graphql.org/September2026/#sec-Types) |
| 3.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Wrapping Types | [sec-Wrapping-Types](https://spec.graphql.org/September2026/#sec-Wrapping-Types) |
| 3.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Input and Output Types | [sec-Input-and-Output-Types](https://spec.graphql.org/September2026/#sec-Input-and-Output-Types) |
| 3.4.3 | &nbsp;&nbsp;&nbsp;&nbsp;Type Extensions | [sec-Type-Extensions](https://spec.graphql.org/September2026/#sec-Type-Extensions) |
| 3.5 | &nbsp;&nbsp;Scalars | [sec-Scalars](https://spec.graphql.org/September2026/#sec-Scalars) |
| 3.5.1 | &nbsp;&nbsp;&nbsp;&nbsp;Int | [sec-Int](https://spec.graphql.org/September2026/#sec-Int) |
| 3.5.2 | &nbsp;&nbsp;&nbsp;&nbsp;Float | [sec-Float](https://spec.graphql.org/September2026/#sec-Float) |
| 3.5.3 | &nbsp;&nbsp;&nbsp;&nbsp;String | [sec-String](https://spec.graphql.org/September2026/#sec-String) |
| 3.5.4 | &nbsp;&nbsp;&nbsp;&nbsp;Boolean | [sec-Boolean](https://spec.graphql.org/September2026/#sec-Boolean) |
| 3.5.5 | &nbsp;&nbsp;&nbsp;&nbsp;ID | [sec-ID](https://spec.graphql.org/September2026/#sec-ID) |
| 3.5.6 | &nbsp;&nbsp;&nbsp;&nbsp;Scalar Extensions | [sec-Scalar-Extensions](https://spec.graphql.org/September2026/#sec-Scalar-Extensions) |
| 3.6 | &nbsp;&nbsp;Objects | [sec-Objects](https://spec.graphql.org/September2026/#sec-Objects) |
| 3.6.1 | &nbsp;&nbsp;&nbsp;&nbsp;Field Arguments | [sec-Field-Arguments](https://spec.graphql.org/September2026/#sec-Field-Arguments) |
| 3.6.2 | &nbsp;&nbsp;&nbsp;&nbsp;Field Deprecation | [sec-Field-Deprecation](https://spec.graphql.org/September2026/#sec-Field-Deprecation) |
| 3.6.3 | &nbsp;&nbsp;&nbsp;&nbsp;Object Extensions | [sec-Object-Extensions](https://spec.graphql.org/September2026/#sec-Object-Extensions) |
| 3.7 | &nbsp;&nbsp;Interfaces | [sec-Interfaces](https://spec.graphql.org/September2026/#sec-Interfaces) |
| 3.7.1 | &nbsp;&nbsp;&nbsp;&nbsp;Interface Extensions | [sec-Interface-Extensions](https://spec.graphql.org/September2026/#sec-Interface-Extensions) |
| 3.8 | &nbsp;&nbsp;Unions | [sec-Unions](https://spec.graphql.org/September2026/#sec-Unions) |
| 3.8.1 | &nbsp;&nbsp;&nbsp;&nbsp;Union Extensions | [sec-Union-Extensions](https://spec.graphql.org/September2026/#sec-Union-Extensions) |
| 3.9 | &nbsp;&nbsp;Enums | [sec-Enums](https://spec.graphql.org/September2026/#sec-Enums) |
| 3.9.1 | &nbsp;&nbsp;&nbsp;&nbsp;Enum Extensions | [sec-Enum-Extensions](https://spec.graphql.org/September2026/#sec-Enum-Extensions) |
| 3.10 | &nbsp;&nbsp;Input Objects | [sec-Input-Objects](https://spec.graphql.org/September2026/#sec-Input-Objects) |
| 3.10.1 | &nbsp;&nbsp;&nbsp;&nbsp;OneOf Input Objects | [sec-OneOf-Input-Objects](https://spec.graphql.org/September2026/#sec-OneOf-Input-Objects) |
| 3.10.2 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Extensions | [sec-Input-Object-Extensions](https://spec.graphql.org/September2026/#sec-Input-Object-Extensions) |
| 3.11 | &nbsp;&nbsp;List | [sec-List](https://spec.graphql.org/September2026/#sec-List) |
| 3.12 | &nbsp;&nbsp;Non-Null | [sec-Non-Null](https://spec.graphql.org/September2026/#sec-Non-Null) |
| 3.12.1 | &nbsp;&nbsp;&nbsp;&nbsp;Combining List and Non-Null | [sec-Combining-List-and-Non-Null](https://spec.graphql.org/September2026/#sec-Combining-List-and-Non-Null) |
| 3.13 | &nbsp;&nbsp;Directives | [sec-Type-System.Directives](https://spec.graphql.org/September2026/#sec-Type-System.Directives) |
| 3.13.1 | &nbsp;&nbsp;&nbsp;&nbsp;@skip | [sec--skip](https://spec.graphql.org/September2026/#sec--skip) |
| 3.13.2 | &nbsp;&nbsp;&nbsp;&nbsp;@include | [sec--include](https://spec.graphql.org/September2026/#sec--include) |
| 3.13.3 | &nbsp;&nbsp;&nbsp;&nbsp;@deprecated | [sec--deprecated](https://spec.graphql.org/September2026/#sec--deprecated) |
| 3.13.4 | &nbsp;&nbsp;&nbsp;&nbsp;@specifiedBy | [sec--specifiedBy](https://spec.graphql.org/September2026/#sec--specifiedBy) |
| 3.13.5 | &nbsp;&nbsp;&nbsp;&nbsp;@oneOf | [sec--oneOf](https://spec.graphql.org/September2026/#sec--oneOf) |
| 3.13.6 | &nbsp;&nbsp;&nbsp;&nbsp;Directive Extensions | [sec-Directive-Extensions](https://spec.graphql.org/September2026/#sec-Directive-Extensions) |
| 4 | Introspection | [sec-Introspection](https://spec.graphql.org/September2026/#sec-Introspection) |
| 4.1 | &nbsp;&nbsp;Type Name Introspection | [sec-Type-Name-Introspection](https://spec.graphql.org/September2026/#sec-Type-Name-Introspection) |
| 4.2 | &nbsp;&nbsp;Schema Introspection | [sec-Schema-Introspection](https://spec.graphql.org/September2026/#sec-Schema-Introspection) |
| 4.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;The __Schema Type | [sec-The-__Schema-Type](https://spec.graphql.org/September2026/#sec-The-__Schema-Type) |
| 4.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;The __Type Type | [sec-The-__Type-Type](https://spec.graphql.org/September2026/#sec-The-__Type-Type) |
| 4.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;The __Field Type | [sec-The-__Field-Type](https://spec.graphql.org/September2026/#sec-The-__Field-Type) |
| 4.2.4 | &nbsp;&nbsp;&nbsp;&nbsp;The __InputValue Type | [sec-The-__InputValue-Type](https://spec.graphql.org/September2026/#sec-The-__InputValue-Type) |
| 4.2.5 | &nbsp;&nbsp;&nbsp;&nbsp;The __EnumValue Type | [sec-The-__EnumValue-Type](https://spec.graphql.org/September2026/#sec-The-__EnumValue-Type) |
| 4.2.6 | &nbsp;&nbsp;&nbsp;&nbsp;The __Directive Type | [sec-The-__Directive-Type](https://spec.graphql.org/September2026/#sec-The-__Directive-Type) |
| 5 | Validation | [sec-Validation](https://spec.graphql.org/September2026/#sec-Validation) |
| 5.1 | &nbsp;&nbsp;Documents | [sec-Documents](https://spec.graphql.org/September2026/#sec-Documents) |
| 5.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;Executable Definitions | [sec-Executable-Definitions](https://spec.graphql.org/September2026/#sec-Executable-Definitions) |
| 5.2 | &nbsp;&nbsp;Operations | [sec-Validation.Operations](https://spec.graphql.org/September2026/#sec-Validation.Operations) |
| 5.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;All Operation Definitions | [sec-All-Operation-Definitions](https://spec.graphql.org/September2026/#sec-All-Operation-Definitions) |
| 5.2.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Operation Type Existence | [sec-Operation-Type-Existence](https://spec.graphql.org/September2026/#sec-Operation-Type-Existence) |
| 5.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;Named Operation Definitions | [sec-Named-Operation-Definitions](https://spec.graphql.org/September2026/#sec-Named-Operation-Definitions) |
| 5.2.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Operation Name Uniqueness | [sec-Operation-Name-Uniqueness](https://spec.graphql.org/September2026/#sec-Operation-Name-Uniqueness) |
| 5.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;Anonymous Operation Definitions | [sec-Anonymous-Operation-Definitions](https://spec.graphql.org/September2026/#sec-Anonymous-Operation-Definitions) |
| 5.2.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Lone Anonymous Operation | [sec-Lone-Anonymous-Operation](https://spec.graphql.org/September2026/#sec-Lone-Anonymous-Operation) |
| 5.2.4 | &nbsp;&nbsp;&nbsp;&nbsp;Subscription Operation Definitions | [sec-Subscription-Operation-Definitions](https://spec.graphql.org/September2026/#sec-Subscription-Operation-Definitions) |
| 5.2.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Single Root Field | [sec-Single-Root-Field](https://spec.graphql.org/September2026/#sec-Single-Root-Field) |
| 5.3 | &nbsp;&nbsp;Fields | [sec-Validation.Fields](https://spec.graphql.org/September2026/#sec-Validation.Fields) |
| 5.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Field Selections | [sec-Field-Selections](https://spec.graphql.org/September2026/#sec-Field-Selections) |
| 5.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;Field Selection Merging | [sec-Field-Selection-Merging](https://spec.graphql.org/September2026/#sec-Field-Selection-Merging) |
| 5.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;Leaf Field Selections | [sec-Leaf-Field-Selections](https://spec.graphql.org/September2026/#sec-Leaf-Field-Selections) |
| 5.4 | &nbsp;&nbsp;Arguments | [sec-Validation.Arguments](https://spec.graphql.org/September2026/#sec-Validation.Arguments) |
| 5.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Argument Names | [sec-Argument-Names](https://spec.graphql.org/September2026/#sec-Argument-Names) |
| 5.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Argument Uniqueness | [sec-Argument-Uniqueness](https://spec.graphql.org/September2026/#sec-Argument-Uniqueness) |
| 5.4.3 | &nbsp;&nbsp;&nbsp;&nbsp;Required Arguments | [sec-Required-Arguments](https://spec.graphql.org/September2026/#sec-Required-Arguments) |
| 5.5 | &nbsp;&nbsp;Fragments | [sec-Validation.Fragments](https://spec.graphql.org/September2026/#sec-Validation.Fragments) |
| 5.5.1 | &nbsp;&nbsp;&nbsp;&nbsp;Fragment Declarations | [sec-Fragment-Declarations](https://spec.graphql.org/September2026/#sec-Fragment-Declarations) |
| 5.5.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Name Uniqueness | [sec-Fragment-Name-Uniqueness](https://spec.graphql.org/September2026/#sec-Fragment-Name-Uniqueness) |
| 5.5.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spread Type Existence | [sec-Fragment-Spread-Type-Existence](https://spec.graphql.org/September2026/#sec-Fragment-Spread-Type-Existence) |
| 5.5.1.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragments on Object, Interface or Union Types | [sec-Fragments-on-Object-Interface-or-Union-Types](https://spec.graphql.org/September2026/#sec-Fragments-on-Object-Interface-or-Union-Types) |
| 5.5.1.4 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragments Must Be Used | [sec-Fragments-Must-Be-Used](https://spec.graphql.org/September2026/#sec-Fragments-Must-Be-Used) |
| 5.5.2 | &nbsp;&nbsp;&nbsp;&nbsp;Fragment Spreads | [sec-Fragment-Spreads](https://spec.graphql.org/September2026/#sec-Fragment-Spreads) |
| 5.5.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spread Target Defined | [sec-Fragment-Spread-Target-Defined](https://spec.graphql.org/September2026/#sec-Fragment-Spread-Target-Defined) |
| 5.5.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spreads Must Not Form Cycles | [sec-Fragment-Spreads-Must-Not-Form-Cycles](https://spec.graphql.org/September2026/#sec-Fragment-Spreads-Must-Not-Form-Cycles) |
| 5.5.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Fragment Spread Is Possible | [sec-Fragment-Spread-Is-Possible](https://spec.graphql.org/September2026/#sec-Fragment-Spread-Is-Possible) |
| 5.5.2.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Object Spreads in Object Scope | [sec-Object-Spreads-in-Object-Scope](https://spec.graphql.org/September2026/#sec-Object-Spreads-in-Object-Scope) |
| 5.5.2.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Abstract Spreads in Object Scope | [sec-Abstract-Spreads-in-Object-Scope](https://spec.graphql.org/September2026/#sec-Abstract-Spreads-in-Object-Scope) |
| 5.5.2.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Object Spreads in Abstract Scope | [sec-Object-Spreads-in-Abstract-Scope](https://spec.graphql.org/September2026/#sec-Object-Spreads-in-Abstract-Scope) |
| 5.5.2.3.4 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Abstract Spreads in Abstract Scope | [sec-Abstract-Spreads-in-Abstract-Scope](https://spec.graphql.org/September2026/#sec-Abstract-Spreads-in-Abstract-Scope) |
| 5.6 | &nbsp;&nbsp;Values | [sec-Values](https://spec.graphql.org/September2026/#sec-Values) |
| 5.6.1 | &nbsp;&nbsp;&nbsp;&nbsp;Values of Correct Type | [sec-Values-of-Correct-Type](https://spec.graphql.org/September2026/#sec-Values-of-Correct-Type) |
| 5.6.2 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Field Names | [sec-Input-Object-Field-Names](https://spec.graphql.org/September2026/#sec-Input-Object-Field-Names) |
| 5.6.3 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Field Uniqueness | [sec-Input-Object-Field-Uniqueness](https://spec.graphql.org/September2026/#sec-Input-Object-Field-Uniqueness) |
| 5.6.4 | &nbsp;&nbsp;&nbsp;&nbsp;Input Object Required Fields | [sec-Input-Object-Required-Fields](https://spec.graphql.org/September2026/#sec-Input-Object-Required-Fields) |
| 5.7 | &nbsp;&nbsp;Directives | [sec-Validation.Directives](https://spec.graphql.org/September2026/#sec-Validation.Directives) |
| 5.7.1 | &nbsp;&nbsp;&nbsp;&nbsp;Directives Are Defined | [sec-Directives-Are-Defined](https://spec.graphql.org/September2026/#sec-Directives-Are-Defined) |
| 5.7.2 | &nbsp;&nbsp;&nbsp;&nbsp;Directives Are in Valid Locations | [sec-Directives-Are-in-Valid-Locations](https://spec.graphql.org/September2026/#sec-Directives-Are-in-Valid-Locations) |
| 5.7.3 | &nbsp;&nbsp;&nbsp;&nbsp;Directives Are Unique per Location | [sec-Directives-Are-Unique-per-Location](https://spec.graphql.org/September2026/#sec-Directives-Are-Unique-per-Location) |
| 5.8 | &nbsp;&nbsp;Variables | [sec-Validation.Variables](https://spec.graphql.org/September2026/#sec-Validation.Variables) |
| 5.8.1 | &nbsp;&nbsp;&nbsp;&nbsp;Variable Uniqueness | [sec-Variable-Uniqueness](https://spec.graphql.org/September2026/#sec-Variable-Uniqueness) |
| 5.8.2 | &nbsp;&nbsp;&nbsp;&nbsp;Variables Are Input Types | [sec-Variables-Are-Input-Types](https://spec.graphql.org/September2026/#sec-Variables-Are-Input-Types) |
| 5.8.3 | &nbsp;&nbsp;&nbsp;&nbsp;All Variable Uses Defined | [sec-All-Variable-Uses-Defined](https://spec.graphql.org/September2026/#sec-All-Variable-Uses-Defined) |
| 5.8.4 | &nbsp;&nbsp;&nbsp;&nbsp;All Variables Used | [sec-All-Variables-Used](https://spec.graphql.org/September2026/#sec-All-Variables-Used) |
| 5.8.5 | &nbsp;&nbsp;&nbsp;&nbsp;All Variable Usages Are Allowed | [sec-All-Variable-Usages-Are-Allowed](https://spec.graphql.org/September2026/#sec-All-Variable-Usages-Are-Allowed) |
| 6 | Execution | [sec-Execution](https://spec.graphql.org/September2026/#sec-Execution) |
| 6.1 | &nbsp;&nbsp;Executing Requests | [sec-Executing-Requests](https://spec.graphql.org/September2026/#sec-Executing-Requests) |
| 6.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;Validating Requests | [sec-Validating-Requests](https://spec.graphql.org/September2026/#sec-Validating-Requests) |
| 6.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;Coercing Variable Values | [sec-Coercing-Variable-Values](https://spec.graphql.org/September2026/#sec-Coercing-Variable-Values) |
| 6.2 | &nbsp;&nbsp;Executing Operations | [sec-Executing-Operations](https://spec.graphql.org/September2026/#sec-Executing-Operations) |
| 6.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;Query | [sec-Query](https://spec.graphql.org/September2026/#sec-Query) |
| 6.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;Mutation | [sec-Mutation](https://spec.graphql.org/September2026/#sec-Mutation) |
| 6.2.3 | &nbsp;&nbsp;&nbsp;&nbsp;Subscription | [sec-Subscription](https://spec.graphql.org/September2026/#sec-Subscription) |
| 6.2.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Source Stream | [sec-Source-Stream](https://spec.graphql.org/September2026/#sec-Source-Stream) |
| 6.2.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Response Stream | [sec-Subscription.Response-Stream](https://spec.graphql.org/September2026/#sec-Subscription.Response-Stream) |
| 6.2.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;Unsubscribe | [sec-Unsubscribe](https://spec.graphql.org/September2026/#sec-Unsubscribe) |
| 6.3 | &nbsp;&nbsp;Executing Selection Sets | [sec-Executing-Selection-Sets](https://spec.graphql.org/September2026/#sec-Executing-Selection-Sets) |
| 6.3.1 | &nbsp;&nbsp;&nbsp;&nbsp;Executing the Root Selection Set | [sec-Executing-the-Root-Selection-Set](https://spec.graphql.org/September2026/#sec-Executing-the-Root-Selection-Set) |
| 6.3.2 | &nbsp;&nbsp;&nbsp;&nbsp;Field Collection | [sec-Field-Collection](https://spec.graphql.org/September2026/#sec-Field-Collection) |
| 6.3.3 | &nbsp;&nbsp;&nbsp;&nbsp;Executing Collected Fields | [sec-Executing-Collected-Fields](https://spec.graphql.org/September2026/#sec-Executing-Collected-Fields) |
| 6.3.4 | &nbsp;&nbsp;&nbsp;&nbsp;Normal and Serial Execution | [sec-Normal-and-Serial-Execution](https://spec.graphql.org/September2026/#sec-Normal-and-Serial-Execution) |
| 6.4 | &nbsp;&nbsp;Executing Fields | [sec-Executing-Fields](https://spec.graphql.org/September2026/#sec-Executing-Fields) |
| 6.4.1 | &nbsp;&nbsp;&nbsp;&nbsp;Coercing Field Arguments | [sec-Coercing-Field-Arguments](https://spec.graphql.org/September2026/#sec-Coercing-Field-Arguments) |
| 6.4.2 | &nbsp;&nbsp;&nbsp;&nbsp;Value Resolution | [sec-Value-Resolution](https://spec.graphql.org/September2026/#sec-Value-Resolution) |
| 6.4.3 | &nbsp;&nbsp;&nbsp;&nbsp;Value Completion | [sec-Value-Completion](https://spec.graphql.org/September2026/#sec-Value-Completion) |
| 6.4.4 | &nbsp;&nbsp;&nbsp;&nbsp;Handling Execution Errors | [sec-Handling-Execution-Errors](https://spec.graphql.org/September2026/#sec-Handling-Execution-Errors) |
| 7 | Response | [sec-Response](https://spec.graphql.org/September2026/#sec-Response) |
| 7.1 | &nbsp;&nbsp;Response Format | [sec-Response-Format](https://spec.graphql.org/September2026/#sec-Response-Format) |
| 7.1.1 | &nbsp;&nbsp;&nbsp;&nbsp;Execution Result | [sec-Execution-Result](https://spec.graphql.org/September2026/#sec-Execution-Result) |
| 7.1.2 | &nbsp;&nbsp;&nbsp;&nbsp;Response Stream | [sec-Response-Format.Response-Stream](https://spec.graphql.org/September2026/#sec-Response-Format.Response-Stream) |
| 7.1.3 | &nbsp;&nbsp;&nbsp;&nbsp;Request Error Result | [sec-Request-Error-Result](https://spec.graphql.org/September2026/#sec-Request-Error-Result) |
| 7.1.4 | &nbsp;&nbsp;&nbsp;&nbsp;Response Position | [sec-Response-Position](https://spec.graphql.org/September2026/#sec-Response-Position) |
| 7.1.5 | &nbsp;&nbsp;&nbsp;&nbsp;Data | [sec-Data](https://spec.graphql.org/September2026/#sec-Data) |
| 7.1.6 | &nbsp;&nbsp;&nbsp;&nbsp;Errors | [sec-Errors](https://spec.graphql.org/September2026/#sec-Errors) |
| 7.1.7 | &nbsp;&nbsp;&nbsp;&nbsp;Extensions | [sec-Extensions](https://spec.graphql.org/September2026/#sec-Extensions) |
| 7.1.8 | &nbsp;&nbsp;&nbsp;&nbsp;Additional Entries | [sec-Additional-Entries](https://spec.graphql.org/September2026/#sec-Additional-Entries) |
| 7.2 | &nbsp;&nbsp;Serialization Format | [sec-Serialization-Format](https://spec.graphql.org/September2026/#sec-Serialization-Format) |
| 7.2.1 | &nbsp;&nbsp;&nbsp;&nbsp;JSON Serialization | [sec-JSON-Serialization](https://spec.graphql.org/September2026/#sec-JSON-Serialization) |
| 7.2.2 | &nbsp;&nbsp;&nbsp;&nbsp;Serialized Map Ordering | [sec-Serialized-Map-Ordering](https://spec.graphql.org/September2026/#sec-Serialized-Map-Ordering) |
| A | Appendix: Conformance | [sec-Appendix-Conformance](https://spec.graphql.org/September2026/#sec-Appendix-Conformance) |
| B | Appendix: Notation Conventions | [sec-Appendix-Notation-Conventions](https://spec.graphql.org/September2026/#sec-Appendix-Notation-Conventions) |
| B.1 | &nbsp;&nbsp;Context-Free Grammar | [sec-Context-Free-Grammar](https://spec.graphql.org/September2026/#sec-Context-Free-Grammar) |
| B.2 | &nbsp;&nbsp;Lexical and Syntactic Grammar | [sec-Lexical-and-Syntactic-Grammar](https://spec.graphql.org/September2026/#sec-Lexical-and-Syntactic-Grammar) |
| B.3 | &nbsp;&nbsp;Grammar Notation | [sec-Grammar-Notation](https://spec.graphql.org/September2026/#sec-Grammar-Notation) |
| B.4 | &nbsp;&nbsp;Grammar Semantics | [sec-Grammar-Semantics](https://spec.graphql.org/September2026/#sec-Grammar-Semantics) |
| B.5 | &nbsp;&nbsp;Algorithms | [sec-Algorithms](https://spec.graphql.org/September2026/#sec-Algorithms) |
| B.6 | &nbsp;&nbsp;Data Collections | [sec-Data-Collections](https://spec.graphql.org/September2026/#sec-Data-Collections) |
| C | Appendix: Grammar Summary | [sec-Appendix-Grammar-Summary](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary) |
| C.1 | &nbsp;&nbsp;Source Text | [sec-Appendix-Grammar-Summary.Source-Text](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary.Source-Text) |
| C.2 | &nbsp;&nbsp;Ignored Tokens | [sec-Appendix-Grammar-Summary.Ignored-Tokens](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary.Ignored-Tokens) |
| C.3 | &nbsp;&nbsp;Lexical Tokens | [sec-Appendix-Grammar-Summary.Lexical-Tokens](https://spec.graphql.org/September2026/#sec-Appendix-Grammar-Summary.Lexical-Tokens) |
| C.4 | &nbsp;&nbsp;Document Syntax | [sec-Document-Syntax](https://spec.graphql.org/September2026/#sec-Document-Syntax) |
| C.5 | &nbsp;&nbsp;Schema Coordinate Syntax | [sec-Schema-Coordinate-Syntax](https://spec.graphql.org/September2026/#sec-Schema-Coordinate-Syntax) |
| D | Appendix: Type System Definitions | [sec-Appendix-Type-System-Definitions](https://spec.graphql.org/September2026/#sec-Appendix-Type-System-Definitions) |
| E | Appendix: Copyright and Licensing | [sec-Appendix-Copyright-and-Licensing](https://spec.graphql.org/September2026/#sec-Appendix-Copyright-and-Licensing) |
