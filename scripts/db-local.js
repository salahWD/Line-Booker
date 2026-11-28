// Local development database: a portable MariaDB kept in .local/ (gitignored), so the app runs
// on this machine without installing a database server or a Windows service.
//
//   npm run db:start   start it in the background (first run: create the data folder + database)
//   npm run db:stop    stop it
//
// `npm run dev` and `npm run db:reset` call `db:start` first. If DATABASE_URL points to another
// host, or something already listens on its port, nothing is started.
//
// Binaries: .local/mariadb (or MARIADB_HOME) must hold the MariaDB Windows ZIP from
// https://mariadb.org/download/ (bin/, lib/, share/). Data: .local/mariadb-data, log: .local/mariadb.log
import dotenv from 'dotenv';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });
const home = path.resolve(process.env.MARIADB_HOME || path.join(root, '.local', 'mariadb'));
const dataDir = path.join(root, '.local', 'mariadb-data');
const logFile = path.join(root, '.local', 'mariadb.log');
const exe = (name) => path.join(home, 'bin', process.platform === 'win32' ? `${name}.exe` : name);

const url = new URL(process.env.DATABASE_URL || 'mysql://root:root@127.0.0.1:3306/booking');
const host = url.hostname === 'localhost' ? '127.0.0.1' : url.hostname;
const port = Number(url.port || 3306);
const user = decodeURIComponent(url.username || 'root');
const password = decodeURIComponent(url.password || '');
const database = decodeURIComponent(url.pathname.replace(/^\//, ''));

const isListening = () =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });

const fail = (message) => {
  console.error(`❌ ${message}`);
  process.exit(1);
};

async function createDatabase() {
  const conn = await mysql.createConnection({ host, port, user, password });
  await conn.query(`create database if not exists \`${database}\` character set utf8mb4 collate utf8mb4_unicode_ci`);
  await conn.end();
}

async function start() {
  if (!['127.0.0.1', '::1'].includes(host)) {
    console.log(`DATABASE_URL points to ${host}: not starting a local database.`);
    return;
  }
  if (await isListening()) {
    await createDatabase().catch((err) => fail(`A server is already listening on port ${port}, but connecting to it failed: ${err.message}`));
    console.log(`✅ Database server already running on ${host}:${port} (database "${database}").`);
    return;
  }
  if (!fs.existsSync(exe('mariadbd'))) {
    fail(
      `No database server on ${host}:${port}, and no portable MariaDB in ${home}.\n` +
        '   Download the MariaDB Windows ZIP (https://mariadb.org/download/) and extract it there\n' +
        '   (so that bin\\mariadbd.exe exists), or point DATABASE_URL at a MySQL/MariaDB you already run.',
    );
  }

  if (!fs.existsSync(path.join(dataDir, 'my.ini'))) {
    console.log('First run: creating the MariaDB data folder…');
    const init = spawnSync(exe('mariadb-install-db'), [`--datadir=${dataDir}`, `--port=${port}`, `--password=${password}`], { encoding: 'utf8' });
    if (init.status !== 0) fail(`mariadb-install-db failed:\n${init.stdout}\n${init.stderr}`);
  }

  const log = fs.openSync(logFile, 'a');
  const server = spawn(
    exe('mariadbd'),
    [`--defaults-file=${path.join(dataDir, 'my.ini')}`, `--port=${port}`, '--bind-address=127.0.0.1', '--character-set-server=utf8mb4', '--collation-server=utf8mb4_unicode_ci'],
    { detached: true, stdio: ['ignore', log, log], windowsHide: true },
  );
  server.unref();

  for (let i = 0; i < 60 && !(await isListening()); i++) await new Promise((r) => setTimeout(r, 500));
  if (!(await isListening())) fail(`MariaDB did not start. See ${logFile}`);
  await createDatabase();
  console.log(`✅ MariaDB started on ${host}:${port} (database "${database}", pid ${server.pid}). Stop it with: npm run db:stop`);
}

async function stop() {
  if (!(await isListening())) {
    console.log(`No database server running on ${host}:${port}.`);
    return;
  }
  const conn = await mysql.createConnection({ host, port, user, password });
  await conn.query('shutdown');
  await conn.end().catch(() => {});
  console.log('✅ MariaDB stopped.');
}

const command = process.argv[2];
if (command === 'start') await start();
else if (command === 'stop') await stop();
else fail('Usage: node scripts/db-local.js start|stop');
