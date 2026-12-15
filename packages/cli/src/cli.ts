#!/usr/bin/env node
import { main } from './run.js';

const code = await main(process.argv.slice(2), {
  out: (text) => console.log(text),
  err: (text) => console.error(text),
});
process.exitCode = code;
