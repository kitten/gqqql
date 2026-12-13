// @ref LLP 0018#admission-pipeline
import type { Document } from '@gqqql/ast';

export const parserAdmissionBounds = Symbol.for('gqqql.parser.admissionBounds');
export interface AdmissionDocument extends Document {
  readonly [parserAdmissionBounds]?: number;
}
export function admissionBoundsOf(document: AdmissionDocument): number | undefined {
  return document[parserAdmissionBounds];
}
