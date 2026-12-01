const initSQL = require('sql.js');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, 'energy.db');

initSQL().then(SQL => {
  let db;

  // Check if database exists
  if (fs.existsSync(dbPath)) {
    const filebuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(filebuffer);
  } else {
    db = new SQL.Database();
  }

  // Create tables
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      email TEXT,
      is_admin INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS meters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meter_type TEXT NOT NULL,
      meter_name TEXT NOT NULL,
      meter_number TEXT UNIQUE,
      unit TEXT NOT NULL,
      previous_year_consumption REAL DEFAULT NULL,
      replaces_meter_id INTEGER DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (replaces_meter_id) REFERENCES meters(id) ON DELETE SET NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS meter_type_settings (
      meter_type TEXT PRIMARY KEY,
      brennwert REAL DEFAULT NULL,
      zustandszahl REAL DEFAULT NULL,
      price_per_unit REAL DEFAULT NULL,
      base_price_per_year REAL DEFAULT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS meter_readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meter_id INTEGER NOT NULL,
      reading_value REAL NOT NULL,
      reading_date DATE NOT NULL,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (meter_id) REFERENCES meters(id) ON DELETE CASCADE
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_readings_meter ON meter_readings(meter_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_readings_date ON meter_readings(reading_date)`);

  // Initialize meter type settings
  db.run('INSERT OR IGNORE INTO meter_type_settings (meter_type) VALUES (?)', ['gas']);
  db.run('INSERT OR IGNORE INTO meter_type_settings (meter_type) VALUES (?)', ['electricity']);

  // Create a default admin user (password: admin123)
  const hashedPassword = bcrypt.hashSync('admin123', 10);

  try {
    db.run('INSERT OR IGNORE INTO users (username, password, email, is_admin) VALUES (?, ?, ?, ?)',
      ['admin', hashedPassword, 'admin@example.com', 1]);

    console.log('Database initialized successfully!');
    console.log('Default admin user created: username=admin, password=admin123');
  } catch (error) {
    console.error('Error creating default user:', error.message);
  }

  // Save database to file
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);

  db.close();
}).catch(err => {
  console.error('Error initializing database:', err);
});
