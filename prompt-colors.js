// Stored values are palette IDs. Never use imported strings as arbitrary styles.
export const promptColors = Object.freeze(["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"]);
export const cleanColor = value => promptColors.includes(value) ? value : "";
export const colorField = value => cleanColor(value) ? { color: value } : {};
export const colorName = value => cleanColor(value) ? value[0].toUpperCase() + value.slice(1) : "No color";

export function colorBadge(value) {
  const color = cleanColor(value);
  return color ? `<span class="color-badge" data-prompt-color="${color}"><span class="color-dot"></span>${colorName(color)}</span>` : "";
}

export function setButtonColor(button, value) {
  const color = cleanColor(value);
  button.value = color;
  button.title = color ? `Change color (${colorName(color)})` : "Set color";
  button.setAttribute("aria-label", button.title);
  button.querySelector(".color-value").innerHTML = colorBadge(color);
}

// A single native dialog keeps the palette above editors, including capture and the vault.
export function setupColorPicker() {
  const dialog = document.getElementById("colorPicker");
  const grid = dialog.querySelector(".color-options");
  grid.innerHTML = promptColors.map(color => `
    <button type="button" value="${color}" data-prompt-color="${color}">
      <span class="color-dot"><i data-lucide="check" aria-hidden="true"></i></span>${colorName(color)}
    </button>`).join("");
  const choices = [...dialog.querySelectorAll("button[value]")];
  let anchor, apply;

  function place() {
    if (!dialog.open || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = dialog.offsetWidth, height = dialog.offsetHeight;
    const below = rect.bottom + 6;
    const top = below + height + 8 <= innerHeight ? below : rect.top - height - 6;
    dialog.style.left = Math.max(8, Math.min(rect.right - width, innerWidth - width - 8)) + "px";
    dialog.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + "px";
  }
  function close() {
    if (!dialog.open) return;
    const trigger = anchor;
    anchor = apply = null;
    for (const option of choices) option.removeAttribute("aria-pressed");
    dialog.close();
    trigger?.focus({ preventScroll: true });
  }
  function open(button, value, onChoose) {
    const color = cleanColor(value);
    anchor = button;
    apply = onChoose;
    for (const option of choices) option.setAttribute("aria-pressed", String(option.value === color));
    dialog.showModal();
    place();
    choices.find(option => option.value === color).focus({ preventScroll: true });
  }
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
  dialog.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button) {
      const choose = apply;
      const changed = choices.includes(button) && button.getAttribute("aria-pressed") === "false";
      close();
      if (changed) choose(button.value);
    } else if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }
  });
  dialog.addEventListener("keydown", event => {
    const index = choices.indexOf(event.target);
    if (index < 0) return;
    const last = choices.length - 1;
    const next = {
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowRight: index === last ? 0 : index + 1,
      ArrowUp: index < 4 ? last : index - 4,
      ArrowDown: index === last ? 0 : Math.min(last, index + 4),
      Home: 0, End: last,
    }[event.key];
    if (typeof next !== "number") return;
    event.preventDefault();
    choices[next].focus();
  });
  window.addEventListener("resize", place);

  function bindField(button) {
    button.onclick = () => open(button, button.value, color => {
      setButtonColor(button, color);
      button.dispatchEvent(new Event("input", { bubbles: true }));
    });
    button.form.addEventListener("reset", () => {
      if (anchor === button) close();
      setButtonColor(button, "");
    });
    setButtonColor(button, "");
  }
  bindField(document.getElementById("captureColorBtn"));
  bindField(document.getElementById("vaultColorBtn"));
  return open;
}
