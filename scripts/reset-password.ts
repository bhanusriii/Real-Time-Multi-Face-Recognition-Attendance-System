/**
 * Administrative CLI Password Reset Utility
 * Usage:
 *   npm run reset-password -- --identifier "admin_1234" --password "<NewStrongPassword>"
 */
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
  const identifier = (args.identifier || args.username || args.email || '').trim().toLowerCase();
  const password = args.password || '';

  if (!identifier || !password) {
    console.error(
      'Usage:\n' +
        '  npm run reset-password -- --identifier "<username_or_email>" --password "<NewStrongPassword>"\n\n' +
        'Password policy: minimum 8 characters containing both letters and numbers.'
    );
    process.exit(1);
  }

  const pwdErr = validatePasswordStrength(password);
  if (pwdErr) {
    console.error(`[Validation Error] ${pwdErr}`);
    process.exit(1);
  }

  const users = dbInstance.listUsers();
  const target = users.find(
    u => u.username.toLowerCase() === identifier || u.email.toLowerCase() === identifier
  );

  if (!target) {
    console.error(`[Not Found] No user account matches '${identifier}'.`);
    process.exit(1);
  }

  try {
    dbInstance.resetUserPassword(target.user_id, password);
    console.log('====================================================');
    console.log('PASSWORD RESET COMPLETED SUCCESSFULLY');
    console.log(`  User ID  : ${target.user_id}`);
    console.log(`  Name     : ${target.name}`);
    console.log(`  Username : ${target.username}`);
    console.log(`  Email    : ${target.email}`);
    console.log(`  Role     : ${target.role}`);
    console.log('  Sessions : All previous active sessions revoked');
    console.log('====================================================');
  } catch (err: any) {
    console.error(`[Reset Failed] ${err.message}`);
    process.exit(1);
  }
}

main();
