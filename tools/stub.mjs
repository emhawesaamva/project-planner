// A script whose subject is built in a later slice: documented stub that exits 0 with a message (Part 9, P0 deliverables).
const [name = 'script', ...rest] = process.argv.slice(2);
process.stdout.write(`${name}: not built yet (${rest.join(' ') || 'a later slice'}); stub, exit 0\n`);
