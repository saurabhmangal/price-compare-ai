/* v2: checks a model reply against a JSON Schema (the subset this extension uses) and against the request itself.
   PCSchema.validate(schema, value) -> list of error strings such as 'sites[1].confidence must be one of high, medium, low'.
   PCSchema.parseReply(text) -> { value } or { error } for raw model text (strips ``` fences, finds the JSON object).
   PCSchema.partialPicks(text) -> site picks already complete in a reply that is still streaming in. */
(function (root) {
  'use strict';

  const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  const typeOk = (v, t) => (t === 'number' ? typeof v === 'number' : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t);

  function validate(schema, value, path, errors) {
    errors = errors || [];
    path = path || '$';
    if (!schema) return errors;
    if (schema.type) {
      const types = [].concat(schema.type);
      if (!types.some((t) => typeOk(value, t))) {
        errors.push(path + ' must be ' + types.join(' or ') + ', got ' + typeOf(value));
        return errors;
      }
    }
    if (schema.enum && !schema.enum.includes(value)) errors.push(path + ' must be one of ' + schema.enum.join(', ') + ', got ' + JSON.stringify(value));
    if (typeof value === 'string') {
      if (schema.minLength != null && value.length < schema.minLength) errors.push(path + ' must have at least ' + schema.minLength + ' characters');
      if (schema.maxLength != null && value.length > schema.maxLength) errors.push(path + ' must have at most ' + schema.maxLength + ' characters');
    }
    if (typeof value === 'number') {
      if (schema.minimum != null && value < schema.minimum) errors.push(path + ' must be at least ' + schema.minimum);
      if (schema.maximum != null && value > schema.maximum) errors.push(path + ' must be at most ' + schema.maximum);
    }
    if (Array.isArray(value)) {
      if (schema.minItems != null && value.length < schema.minItems) errors.push(path + ' must have at least ' + schema.minItems + ' items');
      if (schema.items) value.forEach((v, i) => validate(schema.items, v, path + '[' + i + ']', errors));
    }
    if (typeOf(value) === 'object') {
      for (const k of schema.required || []) if (!(k in value)) errors.push(path + ' is missing required field "' + k + '"');
      const props = schema.properties || {};
      for (const [k, v] of Object.entries(value)) {
        if (props[k]) validate(props[k], v, path + '.' + k, errors);
        else if (schema.additionalProperties === false) errors.push(path + ' has an unexpected field "' + k + '"');
      }
    }
    return errors;
  }

  function parseReply(text) {
    let t = String(text || '').trim();
    if (!t) return { error: 'the reply was empty' };
    const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) t = fence[1].trim();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return { error: 'the reply contains no JSON object' };
    try {
      return { value: JSON.parse(t.slice(a, b + 1)) };
    } catch (e) {
      return { error: 'the reply is not valid JSON (' + e.message + ')' };
    }
  }

  // picks whose site and match_id have fully arrived, e.g. {"site":"flipkart","match_id":"fk3"
  function partialPicks(text) {
    const out = {};
    const re = /"site"\s*:\s*"([a-z]+)"\s*,\s*"match_id"\s*:\s*(null|"([^"]*)")/g;
    let m;
    while ((m = re.exec(String(text || '')))) out[m[1]] = m[3] == null ? null : m[3];
    return out;
  }

  const PCSchema = { validate: (s, v) => validate(s, v), parseReply, partialPicks };
  if (typeof module === 'object' && module.exports) module.exports = PCSchema;
  else root.PCSchema = PCSchema;
})(typeof self !== 'undefined' ? self : this);
