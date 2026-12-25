/** Araçların girdi tanımı: JSON Schema'nın kullandığımız kadarı. */
export type Schema = { description?: string } & (
  | { type: "string"; enum?: readonly string[]; maxLength?: number }
  | { type: "integer" | "number"; minimum?: number; maximum?: number }
  | { type: "boolean" }
  | { type: "array"; items: Schema; maxItems?: number; minItems?: number }
  | { type: "object"; properties?: Record<string, Schema>; required?: readonly string[]; additionalProperties?: boolean }
  // Türü araçta denetlenen değer (hücre, alan değeri gibi).
  | { type?: undefined }
);

/** Yapay zekânın okuyacağı hata; İngilizcedir ve ne yapması gerektiğini söyler. */
export class ToolError extends Error {}

/** Girdiyi denetler. Yanlışsa neresinin yanlış olduğunu söyleyen bir hata fırlatır. */
export function check(value: unknown, schema: Schema, at = "arguments"): void {
  const bad = (wanted: string): never => {
    throw new ToolError(`${at} must be ${wanted}.`);
  };
  switch (schema.type) {
    case "string":
      if (typeof value !== "string") return bad("a string");
      if (schema.enum && !schema.enum.includes(value)) return bad(`one of: ${schema.enum.join(", ")}`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) return bad(`at most ${schema.maxLength} characters`);
      return;
    case "integer":
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value) || (schema.type === "integer" && !Number.isInteger(value))) return bad(schema.type === "integer" ? "a whole number" : "a number");
      if ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum)) return bad(`between ${schema.minimum ?? "-∞"} and ${schema.maximum ?? "∞"}`);
      return;
    case "boolean":
      if (typeof value !== "boolean") return bad("true or false");
      return;
    case "array":
      if (!Array.isArray(value)) return bad("a list");
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return bad(`a list of at most ${schema.maxItems} items`);
      if (schema.minItems !== undefined && value.length < schema.minItems) return bad(`a list of at least ${schema.minItems} items`);
      return value.forEach((item, i) => check(item, schema.items, `${at}[${i}]`));
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return bad("an object");
      const { properties = {}, required = [], additionalProperties } = schema;
      for (const name of required) if ((value as Record<string, unknown>)[name] === undefined) throw new ToolError(`${at}.${name} is required.`);
      for (const [name, item] of Object.entries(value)) {
        if (Object.hasOwn(properties, name)) {
          if (item !== undefined) check(item, properties[name]!, `${at}.${name}`);
        } else if (!additionalProperties) throw new ToolError(`${at}.${name} is not known. Known: ${Object.keys(properties).join(", ") || "none"}.`);
      }
    }
  }
}
