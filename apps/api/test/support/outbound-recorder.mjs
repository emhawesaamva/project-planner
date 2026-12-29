// Loaded with `--import` into a process under test (SEC-001, SEC-630 f; no-outbound.test.ts). It writes one JSON line to the
// file OUTBOUND_LOG for everything the process opens towards somewhere else: a stream socket (which http, https, http2, tls,
// fetch and every client library end in), a datagram, a name lookup, a child process, a worker. It only records; the call goes on.
// The port the process listens on goes to a file of its own beside it, `<OUTBOUND_LOG>.port`: listening is not outbound, and a port
// read from there is the port of this process and of no other.
// It sees what happens in the main thread, after it is loaded. What another `--import` did before it is not recorded: the TypeScript
// loader asks, as it loads, for a unix socket of its parent in the temp folder (`tsx-<uid>/<ppid>.pipe`), here as on the server.
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import childProcess, { ChildProcess } from 'node:child_process';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { basename } from 'node:path';
import workers from 'node:worker_threads';

const file = process.env.OUTBOUND_LOG;
const note = (kind, target) => appendFileSync(file, `${JSON.stringify({ kind, target })}\n`);
const wrap = (object, name, kind, targetOf) => {
  const original = object[name];
  object[name] = function recorded(...args) {
    note(kind, targetOf(args));
    return original.apply(this, args);
  };
};

wrap(net.Socket.prototype, 'connect', 'socket', (args) => {
  const [first] = Array.isArray(args[0]) ? args[0] : args; // net.connect passes its arguments on as one array
  if (typeof first === 'object' && first !== null) return first.path ?? `${first.host ?? 'localhost'}:${first.port}`;
  return typeof first === 'number' || /^\d+$/.test(String(first)) ? `${typeof args[1] === 'string' ? args[1] : 'localhost'}:${first}` : String(first);
});
wrap(dgram.Socket.prototype, 'send', 'datagram', () => 'udp');
wrap(dgram.Socket.prototype, 'connect', 'datagram', () => 'udp');
for (const holder of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(holder)) {
    if (/^(?:lookup|resolve|reverse)/.test(name) && typeof holder[name] === 'function') wrap(holder, name, 'dns', (args) => String(args[0]));
  }
}
for (const name of ['resolve', 'resolve4', 'resolveSrv', 'resolveTxt']) if (typeof dns.Resolver.prototype[name] !== 'function') throw new Error(`the recorder does not reach dns.Resolver.${name}`);
wrap(ChildProcess.prototype, 'spawn', 'process', ([options]) => basename(String(options?.file)));
for (const name of ['spawnSync', 'execFileSync', 'execSync']) wrap(childProcess, name, 'process', ([command]) => basename(String(command))); // these do not pass by ChildProcess
workers.Worker = class extends workers.Worker {
  constructor(...args) {
    note('worker', String(args[0]));
    super(...args);
  }
};
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function reported(...args) {
  this.once('listening', () => {
    const address = this.address();
    if (typeof address !== 'object' || address === null) return;
    writeFileSync(`${file}.port.part`, String(address.port));
    renameSync(`${file}.port.part`, `${file}.port`); // whole or not there
  });
  return listen.apply(this, args);
};
syncBuiltinESMExports();
note('recorder', 'on');
