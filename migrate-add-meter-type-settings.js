const initSQL = require('sql.js');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'energy.db');

console.log('Creating meter_type_settings table...\n');

initSQL().then(SQL => {
  if (!fs.existsSync(dbPath)) {
    console.log('Database does not exist. Run npm run init-db first.');
    return;
  }

  const filebuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(filebuffer);

  try {
    // Create meter_type_settings table
    db.run(`
      CREATE TABLE IF NOT EXISTS meter_type_settings (
        meter_type TEXT PRIMARY KEY,
        brennwert REAL DEFAULT NULL,
        zustandszahl REAL DEFAULT NULL,
        price_per_unit REAL DEFAULT NULL,
        base_price_per_year REAL DEFAULT NULL
      )
    `);

    // Initialize with default values for gas and electricity
    db.run(`INSERT OR IGNORE INTO meter_type_settings (meter_type) VALUES ('gas')`);
    db.run(`INSERT OR IGNORE INTO meter_type_settings (meter_type) VALUES ('electricity')`);

    // Migrate existing values from meters table (take from first meter of each type)
    const gasMeter = db.exec(`
      SELECT brennwert, zustandszahl, price_per_unit, base_price_per_year
      FROM meters
      WHERE meter_type = 'gas'
      AND (brennwert IS NOT NULL OR price_per_unit IS NOT NULL)
      LIMIT 1
    `);

    if (gasMeter.length > 0 && gasMeter[0].values.length > 0) {
      const [brennwert, zustandszahl, price, base] = gasMeter[0].values[0];
      console.log('Migrating gas settings from existing meter...');
      db.run(`
        UPDATE meter_type_settings
        SET brennwert = ?, zustandszahl = ?, price_per_unit = ?, base_price_per_year = ?
        WHERE meter_type = 'gas'
      `, [brennwert, zustandszahl, price, base]);
    }

    const elecMeter = db.exec(`
      SELECT price_per_unit, base_price_per_year
      FROM meters
      WHERE meter_type = 'electricity'
      AND price_per_unit IS NOT NULL
      LIMIT 1
    `);

    if (elecMeter.length > 0 && elecMeter[0].values.length > 0) {
      const [price, base] = elecMeter[0].values[0];
      console.log('Migrating electricity settings from existing meter...');
      db.run(`
        UPDATE meter_type_settings
        SET price_per_unit = ?, base_price_per_year = ?
        WHERE meter_type = 'electricity'
      `, [price, base]);
    }

    console.log('✓ Migration completed successfully!');
    console.log('✓ Created meter_type_settings table');
    console.log('✓ Migrated existing settings');
    console.log('\nNote: You can now remove brennwert, zustandszahl, price_per_unit,');
    console.log('      and base_price_per_year columns from meters table.');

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
