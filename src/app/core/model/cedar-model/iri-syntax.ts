import { IdentifierPolicy, TextPolicy } from 'cedar-model-typescript-library';

export const trimIriInputPadding = (value: string): string => TextPolicy.trimInputPadding(value);

/** Identifier syntax shared with the model; resolution and membership belong to the host. */
export function validAbsoluteIri(value: string): boolean {
  return IdentifierPolicy.isValidAuthoringIri(value);
}

/** Whether the value is an IRI written in full, which an annotation key, a property and a class have to be. */
export function validStandaloneIri(value: string): boolean {
  return IdentifierPolicy.isValidAnnotationKey(value) && validAbsoluteIri(value);
}
