export function appendDefinedAssignment(
  fields: string[],
  values: any[],
  literalClause: string,
  value: unknown
): void {
  if (value === undefined) return;
  fields.push(literalClause);
  values.push(value);
}
