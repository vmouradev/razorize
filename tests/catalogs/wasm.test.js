process.env.BLAZOR_HOST = "wasm";
for (const name of ["hybrid", "effects", "classes", "dates", "browser", "space-key"]) await import(`./${name}.test.js`);
