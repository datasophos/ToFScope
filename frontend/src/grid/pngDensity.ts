// Canvas PNGs declare 96 DPI. Set the intended print size using the PNG pHYs chunk.
export async function setPngDensity(blob: Blob, dpi: number): Promise<Blob> {
  const data = await blob.arrayBuffer();
  const source = new DataView(data);
  const pixelsPerMeter = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const fields = new DataView(chunk.buffer);
  fields.setUint32(0, 9);
  fields.setUint32(4, 0x70485973); // pHYs
  fields.setUint32(8, pixelsPerMeter);
  fields.setUint32(12, pixelsPerMeter);
  chunk[16] = 1; // metres

  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 17)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  fields.setUint32(17, crc ^ 0xffffffff);

  for (let offset = 8; offset + 12 <= data.byteLength;) {
    const type = source.getUint32(offset + 4);
    const next = offset + 12 + source.getUint32(offset);
    if (type === 0x70485973 || type === 0x49444154) {
      // pHYs or first IDAT
      return new Blob(
        [
          data.slice(0, offset),
          chunk,
          data.slice(type === 0x70485973 ? next : offset),
        ],
        { type: "image/png" },
      );
    }
    offset = next;
  }
  throw new Error("Could not set the PNG print resolution.");
}
