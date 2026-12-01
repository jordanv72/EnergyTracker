const initSQL = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'energy.db');

console.log('Checking database structure and data...\n');

initSQL().then(SQL => {
  if (!fs.existsSync(dbPath)) {
    console.log('Database does not exist.');
    return;
  }

  const filebuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(filebuffer);

  try {
    // Check meters table structure
    console.log('=== METERS TABLE STRUCTURE ===');
    const metersInfo = db.exec("PRAGMA table_info(meters)");
    if (metersInfo.length > 0) {
      console.log('Columns:', metersInfo[0].values.map(v => v[1]).join(', '));
    }

    // Check all meters
    console.log('\n=== ALL METERS ===');
    const meters = db.exec('SELECT id, meter_name, meter_type FROM meters');
    if (meters.length > 0 && meters[0].values.length > 0) {
      console.log('ID | Meter Name | Type');
      console.log('---+------------+------');
      meters[0].values.forEach(row => {
        console.log(`${row[0]} | ${row[1]} | ${row[2]}`);
      });
      console.log(`\nTotal meters: ${meters[0].values.length}`);
    } else {
      console.log('No meters found');
    }

    // Check all users
    console.log('\n=== ALL USERS ===');
    const users = db.exec('SELECT id, username, is_admin FROM users');
    if (users.length > 0 && users[0].values.length > 0) {
      console.log('ID | Username | Admin');
      console.log('---+----------+------');
      users[0].values.forEach(row => {
        console.log(`${row[0]} | ${row[1]} | ${row[2] === 1 ? 'Yes' : 'No'}`);
      });
      console.log(`\nTotal users: ${users[0].values.length}`);
    } else {
      console.log('No users found');
    }

    // Check readings
    console.log('\n=== READINGS COUNT PER METER ===');
    const readings = db.exec('SELECT meter_id, COUNT(*) as count FROM meter_readings GROUP BY meter_id');
    if (readings.length > 0 && readings[0].values.length > 0) {
      console.log('Meter ID | Readings');
      console.log('---------+---------');
      readings[0].values.forEach(row => {
        console.log(`${row[0]} | ${row[1]}`);
      });
    } else {
      console.log('No readings found');
    }

  } catch (error) {
    console.error('Error:', error.message);
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
