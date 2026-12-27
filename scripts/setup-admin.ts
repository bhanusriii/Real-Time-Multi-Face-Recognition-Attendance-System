/**
 * Safe One-Time Initial Administrator Account Setup CLI
 * Usage:
 *   npm run setup-admin -- --name "Dr. Admin" --email "admin@lbrce.ac.in" --username "admin" --password "<StrongPassword>"
 * Or via environment variables:
 *   INITIAL_ADMIN_NAME="..." INITIAL_ADMIN_EMAIL="..." INITIAL_ADMIN_USERNAME="..." INITIAL_ADMIN_PASSWORD="..." npm run setup-admin
 */
import fs from 'node:fs';
import path from 'node:path';
import { dbInstance, validatePasswordStrength } from '../src/server/database.ts';

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const cur = argv[i];
    if (cur.startsWith('--')) {
      const key = cur.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = 'true';
      }
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const force = args.force === 'true';

  const existingAdminCount = dbInstance.getAdminCount();
  if (existingAdminCount > 0 && !force) {
    console.error(
      `[Aborted] ${existingAdminCount} active Administrator account(s) already exist in attendance.db.\n` +
        `Sign in to the Admin dashboard to manage users, or pass --force if provisioning an additional emergency Admin.`
    );
    process.exit(1);
  }

  const name = (args.name || process.env.INITIAL_ADMIN_NAME || '').trim();
  const email = (args.email || process.env.INITIAL_ADMIN_EMAIL || '').trim();
  const username = (args.username || process.env.INITIAL_ADMIN_USERNAME || '').trim();
  const password = args.password || process.env.INITIAL_ADMIN_PASSWORD || '';
  const department = (args.department || 'Administration').trim();

  if (!name || !email || !username || !password) {
    console.error(
      'Usage:\n' +
        '  npm run setup-admin -- --name "Full Name" --email "admin@lbrce.ac.in" --username "admin" --password "<StrongPassword>"\n\n' +
        'Password policy: minimum 8 characters containing both letters and numbers (never use universal default passwords).'
    );
    process.exit(1);
  }

  const pwdErr = validatePasswordStrength(password);
  if (pwdErr) {
    console.error(`[Validation Error] ${pwdErr}`);
    process.exit(1);
  }

  try {
    const created = dbInstance.createUser({
      name,
      username,
      email,
      password,
      role: 'admin',
      department,
      is_active: true,
    });

    const tokenFile = path.resolve(process.cwd(), '.admin_setup_token');
    if (fs.existsSync(tokenFile)) {
      fs.unlinkSync(tokenFile);
    }

    console.log('====================================================');
    console.log('INITIAL ADMINISTRATOR PROVISIONED SUCCESSFULLY');
    console.log(`  ID         : ${created.id}`);
    console.log(`  Name       : ${created.name}`);
    console.log(`  Username   : ${created.username}`);
    console.log(`  Email      : ${created.email}`);
    console.log(`  Role       : ${created.role}`);
    console.log('====================================================');
  } catch (err: any) {
    console.error(`[Setup Failed] ${err.message}`);
    process.exit(1);
  }
}

main();
