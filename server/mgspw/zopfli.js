// zopfli (better deflate than zlib) for archive entries that must fit their original space.
// The @gfx/zopfli module installs process-wide "uncaughtException" / "unhandledRejection" handlers when it
// loads (its Emscripten runtime aborts the process on any unhandled rejection), which would take down the
// whole dev server. It is therefore loaded only when needed and those handlers are removed again.
let lib = null;

async function load() {
  if (lib) return lib;
  const before = {
    uncaughtException: process.listeners('uncaughtException'),
    unhandledRejection: process.listeners('unhandledRejection'),
  };
  lib = await import('@gfx/zopfli');
  for (const [event, kept] of Object.entries(before)) {
    for (const l of process.listeners(event)) if (!kept.includes(l)) process.removeListener(event, l);
  }
  return lib;
}

// zlib-format (header + deflate + adler32) stream, readable by zlib.inflateSync.
export async function zopfliZlib(data, iterations = 15) {
  const { zlibAsync } = await load();
  return Buffer.from(await zlibAsync(data, { numiterations: iterations }));
}
