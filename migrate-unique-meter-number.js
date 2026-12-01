const initSQL = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'energy.db');

console.log('Adding unique constraint to meter_number...\n');

initSQL().then(SQL => {
  if (!fs.existsSync(dbPath)) {
    console.log('Database does not exist. Run npm run init-db first.');
    return;
  }

  const filebuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(filebuffer);

  try {
    console.log('Checking for duplicate meter numbers...');

    // Find duplicates
    const duplicates = db.exec(`
      SELECT meter_number, COUNT(*) as count
      FROM meters
      WHERE meter_number IS NOT NULL AND meter_number != ''
      GROUP BY meter_number
      HAVING count > 1
    `);

    if (duplicates.length > 0 && duplicates[0].values.length > 0) {
      console.log('\n⚠️  WARNING: Found duplicate meter numbers:');
      duplicates[0].values.forEach(r => {
        console.log(`  - "${r[0]}" appears ${r[1]} times`);
      });
      console.log('\nPlease fix these duplicates before running this migration.');
      console.log('You can run this query to see which meters:');
      console.log('  SELECT id, meter_name, meter_number FROM meters WHERE meter_number IN (...)');
      db.close();
      return;
    }

    console.log('No duplicates found. Recreating table with unique constraint...');

    // Create new table with unique constraint
    db.run(`
      CREATE TABLE meters_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meter_type TEXT NOT NULL,
        meter_name TEXT NOT NULL,
        meter_number TEXT UNIQUE,
        unit TEXT NOT NULL,
        brennwert REAL DEFAULT NULL,
        zustandszahl REAL DEFAULT NULL,
        price_per_unit REAL DEFAULT NULL,
        base_price_per_year REAL DEFAULT NULL,
        previous_year_consumption REAL DEFAULT NULL,
        replaces_meter_id INTEGER DEFAULT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (replaces_meter_id) REFERENCES meters(id) ON DELETE SET NULL
      )
    `);

    // Copy data
    db.run(`
      INSERT INTO meters_new
      SELECT * FROM meters
    `);

    // Drop old table
    db.run('DROP TABLE meters');

    // Rename new table
    db.run('ALTER TABLE meters_new RENAME TO meters');

    console.log('✓ Migration completed successfully!');
    console.log('✓ meter_number now has a unique constraint');
    console.log('✓ Empty strings and NULL values are still allowed');

    // Save database
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(dbPath, buffer);

  } catch (error) {
    console.error('✗ Migration failed:', error.message);
  }

  db.close();
}).catch(err => {
  console.error('Error:', err);
});
