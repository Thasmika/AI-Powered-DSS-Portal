// Usage: npm run add-user -- <username> <password> ["Full Name"] [admin|manager|site] [SITE]
//   site users (Module 1.3 OT Recovery) also need the site code they fill in, e.g.:
//   npm run add-user -- vajira "Secret#123" "Vajira" site OFC
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { addUser } = require('../src/auth');

const [username, password, fullName, role, site] = process.argv.slice(2);
if (!username || !password) {
  console.log('Usage: npm run add-user -- <username> <password> ["Full Name"] [admin|manager|site] [SITE]');
  process.exit(1);
}
try {
  const r = role === 'admin' ? 'admin' : role === 'site' ? 'site' : 'manager';
  addUser({ username, password, fullName, role: r, site });
  console.log(`User "${username.toLowerCase()}" created${r === 'site' ? ` for site ${String(site).toUpperCase()}` : ''}.`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
