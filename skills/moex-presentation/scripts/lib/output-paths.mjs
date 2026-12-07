import { realpath, stat } from 'node:fs/promises';
import { resolve, dirname, join, basename } from 'node:path';

async function canonicalPath(filename) {
  const absolute = resolve(filename);
  let value;
  try { value = await realpath(absolute); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = dirname(absolute);
    value = parent === absolute ? absolute : join(await canonicalPath(parent), basename(absolute));
  }
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

const statIfPresent = filename => stat(filename, { bigint: true }).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});

/** Protect both path aliases and hard links before writing generated output. */
export async function protectInputs(output, inputs, message = 'Output would overwrite an input') {
  const target = await canonicalPath(output);
  const targetInfo = await statIfPresent(output);
  for (const input of inputs) {
    const original = await canonicalPath(input);
    const originalInfo = targetInfo ? await statIfPresent(input) : null;
    if (target === original || (targetInfo && originalInfo && targetInfo.ino && targetInfo.dev === originalInfo.dev && targetInfo.ino === originalInfo.ino)) {
      throw new Error(`${message}: ${output} (input: ${input}).`);
    }
  }
}
