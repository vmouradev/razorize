process.env.BLAZOR_HOST = "wasm";
for (const name of ["effects", "classes", "dates", "browser"]) await import(`./${name}.test.js`);
