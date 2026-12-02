export const commandCollection = "Terminal commands";
export function isCommand(item) {
  return item?.kind === "command" || (typeof item?.collection === "string" && item.collection.trim().toLowerCase() === commandCollection.toLowerCase());
}
export function itemVariables(item) { return isCommand(item) ? [] : extractVariables(item?.content || ""); }
export function itemText(item, values, trim = false) {
  return isCommand(item) ? item.content : fillVariables(item?.content || "", values, trim);
}
// Square brackets require an uppercase name so normal prose and Markdown links stay literal.
const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}|\[([A-Z][A-Z0-9_. -]*(?:['’][sS])?)\](?!\()/g;
function variableKey(name) { return name.trim().replace(/['’][sS]$/, "").toLowerCase().replace(/\s+/g, "_"); }
export function extractVariables(content) {
  return [...new Set([...String(content).matchAll(PLACEHOLDER)].map((m) => variableKey(m[1] || m[2])))];
}
export function fillVariables(content, values, trim = false) {
  return content.replace(PLACEHOLDER, (match, curly, square) => {
    const key = variableKey(curly || square);
    const value = Object.hasOwn(values, key) ? values[key] : "";
    if (typeof value !== "string" || !value.trim()) return match;
    return (trim ? value.trim() : value) + (square && /['’][sS]$/.test(square) ? "'s" : "");
  });
}
