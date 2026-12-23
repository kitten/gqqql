// @ref LLP 0009#field-plans
import type { SelectionSet } from '@gqqql/ast';
import type { ScopeIndex, SelectionScope } from './plan';

export class RequestScope implements SelectionScope {
  #compiled?: SelectionScope['concrete'];
  #view?: SelectionScope;

  constructor(
    readonly sets: readonly SelectionSet[],
    readonly index: number,
  ) {}

  get concrete(): SelectionScope['concrete'] {
    return (this.#compiled ??= new WeakMap());
  }

  get compiled(): SelectionScope['concrete'] | undefined {
    return this.#compiled;
  }

  view(): SelectionScope {
    return (this.#view ??= { sets: this.sets, concrete: this.concrete });
  }
}

export class RequestScopeIndex implements ScopeIndex {
  #singles?: WeakMap<SelectionSet, RequestScope>;
  #rest?: ScopeIndex['rest'];
  #length = 0;

  get singles(): WeakMap<SelectionSet, RequestScope> {
    return (this.#singles ??= new WeakMap());
  }

  get rest(): ScopeIndex['rest'] {
    return (this.#rest ??= new WeakMap());
  }

  make(sets: readonly SelectionSet[]): RequestScope {
    return new RequestScope(sets, this.#length++);
  }
}

export function resolverScope(scope: SelectionScope | undefined): SelectionScope | undefined {
  return scope instanceof RequestScope ? scope.view() : scope;
}
