// SPDX-License-Identifier: GPL-2.0-or-later
// Reads the PNG pictures OBS saves: 8-bit RGB or RGBA, not interlaced.
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

export class Picture {
  constructor(width, height, channels, data) {
    Object.assign(this, { width, height, channels, data });
  }

  /** [red, green, blue] */
  pixel(x, y) {
    const i = (y * this.width + x) * this.channels;
    return [this.data[i], this.data[i + 1], this.data[i + 2]];
  }

  /** How many pixels are clearly not black. */
  ink() {
    let count = 0;
    for (let i = 0; i < this.data.length; i += this.channels) if (Math.max(this.data[i], this.data[i + 1], this.data[i + 2]) > 40) count++;
    return count;
  }

  /** How many pixels differ clearly from another picture of the same size. */
  difference(other) {
    if (other.data.length !== this.data.length) return Infinity;
    let count = 0;
    for (let i = 0; i < this.data.length; i += this.channels) if ([0, 1, 2].some((c) => Math.abs(this.data[i + c] - other.data[i + c]) > 3)) count++;
    return count;
  }
}

/** Throws if the file is not complete yet. */
export function readPng(file) {
  const bytes = readFileSync(file);
  if (bytes.length < 8 || bytes.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG');
  let header = null;
  let finished = false;
  const parts = [];
  for (let at = 8; at + 8 <= bytes.length && !finished; ) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (body.length !== size) throw new Error('incomplete');
    if (type === 'IHDR') header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colour: body[9], interlaced: body[12] };
    else if (type === 'IDAT') parts.push(body);
    else if (type === 'IEND') finished = true;
    at += size + 12;
  }
  if (!header || !finished) throw new Error('incomplete');
  if (header.depth !== 8 || ![2, 6].includes(header.colour) || header.interlaced) throw new Error('unexpected PNG format');

  const channels = header.colour === 6 ? 4 : 3;
  const row = header.width * channels;
  const raw = inflateSync(Buffer.concat(parts));
  const out = Buffer.alloc(row * header.height);
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const at = y * row + x;
      const left = x >= channels ? out[at - channels] : 0;
      const up = y > 0 ? out[at - row] : 0;
      const corner = x >= channels && y > 0 ? out[at - row - channels] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - corner;
        const [a, b, c] = [left, up, corner].map((v) => Math.abs(estimate - v));
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      out[at] = raw[y * (row + 1) + 1 + x] + add;
    }
  }
  return new Picture(header.width, header.height, channels, out);
}
