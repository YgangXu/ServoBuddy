/** MCUViewer 1.1.0 VariableHandler::addNewVariable copy naming. */
export function copyVariableName(name: string, taken: ReadonlySet<string>): string {
  const cut = name.indexOf("_copy_");
  const base = cut >= 0 ? name.slice(0, cut) : name;
  let num = 0;
  while (taken.has(base + "_copy_" + num)) num++;
  while (taken.has(base + num)) num++;
  return base + "_copy_" + num;
}

export function randomVariableColor(): string {
  const value = Math.floor(Math.random() * 0x1000000);
  return "#" + value.toString(16).padStart(6, "0");
}
