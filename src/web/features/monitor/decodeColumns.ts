export function decodeColumns(bytes: ArrayBuffer, ids: string[], count: number) {
  if (bytes.byteLength !== ids.length * count * 5) throw new Error("显示样本长度不匹配");
  const view = new DataView(bytes);
  const columns = new Map<string, number[]>();
  ids.forEach((id, col) => {
    const values = new Array<number>(count);
    for (let row = 0; row < count; row++) {
      const offset = (row * ids.length + col) * 5;
      const value = view.getFloat32(offset, true);
      values[row] = view.getUint8(offset + 4) === 0 && Number.isFinite(value) ? value : NaN;
    }
    columns.set(id, values);
  });
  return columns;
}
