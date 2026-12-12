export const commandCollection = "Terminal commands";
export function isCommand(item) {
  return item?.kind === "command" || (typeof item?.collection === "string" && item.collection.trim().toLowerCase() === commandCollection.toLowerCase());
}
export function itemVariables(item) { return isCommand(item) ? [] : extractVariables(item?.content || ""); }
export function itemText(item, values, trim = false) {
  return isCommand(item) ? item.content : fillVariables(item?.content || "", values, trim);
}
// Square brackets require an uppercase name so normal prose and Markdown links stay literal.
const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.-]+)\s*(?:=([^{}\r\n]+))?\}\}|\[([A-Z][A-Z0-9_. -]*(?:['’][sS])?)\](?!\()/g;
function variableKey(name) { return name.trim().replace(/['’][sS]$/, "").toLowerCase().replace(/\s+/g, "_"); }
export function extractVariables(content) {
  return [...new Set([...String(content).matchAll(PLACEHOLDER)].map((m) => variableKey(m[1] || m[3])))];
}
// A single value pre-fills a text field. Two or more values offer a choice.
export function inputOptions(item) {
  const options = Object.create(null);
  if (!isCommand(item)) {
    for (const [, name, raw] of String(item?.content || "").matchAll(PLACEHOLDER)) {
      if (!name || !raw) continue;
      const choices = [...new Set(raw.split("|").map(v => v.trim()).filter(Boolean))];
      if (choices.length) options[variableKey(name)] ??= choices;
    }
  }
  return options;
}
export function inputControl(attributes, key, values, options, escape) {
  const choices = options[key] || [];
  if (!Object.hasOwn(values, key) || (choices.length > 1 && !choices.includes(values[key]))) values[key] = choices[0] || "";
  const value = values[key];
  if (choices.length < 2) return `<input ${attributes} type="text" autocomplete="off" value="${escape(value)}">`;
  return `<select ${attributes}>${choices.map(choice => `<option value="${escape(choice)}"${choice === value ? " selected" : ""}>${escape(choice)}</option>`).join("")}</select>`;
}
export function fillVariables(content, values, trim = false) {
  return content.replace(PLACEHOLDER, (match, curly, defaults, square) => {
    const key = variableKey(curly || square);
    const value = Object.hasOwn(values, key) ? values[key] : defaults?.split("|", 1)[0].trim() || "";
    if (typeof value !== "string" || !value.trim()) return match;
    return (trim ? value.trim() : value) + (square && /['’][sS]$/.test(square) ? "'s" : "");
  });
}
