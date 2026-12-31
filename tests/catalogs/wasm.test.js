process.env.BLAZOR_HOST = "wasm";
for (const name of ["hybrid", "effects", "classes", "dates", "browser", "space-key", "keyboard-order", "timer-frame-order"]) await import(`./${name}.test.js`);
