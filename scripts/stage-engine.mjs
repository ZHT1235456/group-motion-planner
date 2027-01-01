import { copyFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const source = 'src-tauri/target/wasm32-unknown-unknown/release/motion_planner.wasm'
const binary = readFileSync(source)
const mod = new WebAssembly.Module(binary)
assert.ok(WebAssembly.Module.imports(mod).length === 0)
const names = WebAssembly.Module.exports(mod).map((x) => x.name)
for (const n of ['memory', 'start', 'advance', 'data']) assert.ok(names.includes(n))
copyFileSync(source, 'dist/planner.wasm')
console.log('Rust planner', binary.length, 'bytes')
