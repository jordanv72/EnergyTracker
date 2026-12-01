const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const initSQL = require('sql.js');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');

const app = express();
const dbPath = path.join(__dirname, 'energy.db');
let SQL;
let db;

// Initialize database
async function initDatabase() {
  SQL = await initSQL();
  if (fs.existsSync(dbPath)) {
    const filebuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(filebuffer);
  } else {
    throw new Error('Database not initialized. Run: npm run init-db');
  }
}

// Save database to file
function saveDatabase() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

// Helper to run queries
function dbGet(query, params = []) {
  const stmt = db.prepare(query);
  stmt.bind(params);
  if (stmt.step()) {
    return stmt.getAsObject();
  }
  stmt.free();
  return null;
}

function dbAll(query, params = []) {
  const stmt = db.prepare(query);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function dbRun(query, params = []) {
  db.run(query, params);
  saveDatabase();
}

// Middleware
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());
app.use(session({
  secret: 'energy-tracker-secret-key-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 } // 24 hours
}));

// Auth middleware
function requireAuth(req, res, next) {
  if (req.session.userId) {
    next();
  } else {
    res.redirect('/login');
  }
}

// Admin middleware
function requireAdmin(req, res, next) {
  if (req.session.userId && req.session.isAdmin) {
    next();
  } else {
    res.status(403).send('Access denied. Admin privileges required.');
  }
}

// Routes
app.get('/', (req, res) => {
  if (req.session.userId) {
    res.redirect('/dashboard');
  } else {
    res.redirect('/login');
  }
});

app.get('/login', (req, res) => {
  res.render('login', { error: null });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const user = dbGet('SELECT * FROM users WHERE username = ?', [username]);

  if (user && bcrypt.compareSync(password, user.password)) {
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.isAdmin = user.is_admin === 1;
    res.redirect('/dashboard');
  } else {
    res.render('login', { error: 'Invalid username or password' });
  }
});

app.get('/register', (req, res) => {
  res.render('register', { error: null });
});

app.post('/register', (req, res) => {
  const { username, password, email } = req.body;
  const hashedPassword = bcrypt.hashSync(password, 10);

  try {
    dbRun('INSERT INTO users (username, password, email) VALUES (?, ?, ?)',
      [username, hashedPassword, email]);
    res.redirect('/login');
  } catch (error) {
    res.render('register', { error: 'Username already exists' });
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

app.get('/dashboard', requireAuth, (req, res) => {
  // Get only active meters (not replaced by another meter)
  const meters = dbAll(`
    SELECT m.*,
           (SELECT reading_value FROM meter_readings WHERE meter_id = m.id ORDER BY reading_date DESC LIMIT 1) as last_reading,
           (SELECT reading_date FROM meter_readings WHERE meter_id = m.id ORDER BY reading_date DESC LIMIT 1) as last_reading_date,
           (SELECT COUNT(*) FROM meter_readings WHERE meter_id = m.id) as reading_count
    FROM meters m
    WHERE m.id NOT IN (SELECT replaces_meter_id FROM meters WHERE replaces_meter_id IS NOT NULL)
    ORDER BY m.created_at DESC
  `);

  // Get replaced/archived meters
  const archivedMeters = dbAll(`
    SELECT m.*,
           (SELECT reading_value FROM meter_readings WHERE meter_id = m.id ORDER BY reading_date DESC LIMIT 1) as last_reading,
           (SELECT reading_date FROM meter_readings WHERE meter_id = m.id ORDER BY reading_date DESC LIMIT 1) as last_reading_date,
           (SELECT COUNT(*) FROM meter_readings WHERE meter_id = m.id) as reading_count
    FROM meters m
    WHERE m.id IN (SELECT replaces_meter_id FROM meters WHERE replaces_meter_id IS NOT NULL)
    ORDER BY m.created_at DESC
  `);

  // Get all readings with meter info (shared across all users)
  const readings = dbAll(`
    SELECT r.*, m.meter_name, m.meter_type, m.unit
    FROM meter_readings r
    JOIN meters m ON r.meter_id = m.id
    ORDER BY r.reading_date DESC
    LIMIT 50
  `);

  res.render('dashboard', {
    username: req.session.username,
    isAdmin: req.session.isAdmin,
    meters,
    archivedMeters,
    readings
  });
});

app.get('/overview', requireAuth, (req, res) => {
  res.render('overview', {
    username: req.session.username,
    isAdmin: req.session.isAdmin
  });
});

app.get('/settings', requireAuth, (req, res) => {
  const gasSettings = dbGet('SELECT * FROM meter_type_settings WHERE meter_type = ?', ['gas']) || {};
  const electricitySettings = dbGet('SELECT * FROM meter_type_settings WHERE meter_type = ?', ['electricity']) || {};

  res.render('settings', {
    username: req.session.username,
    isAdmin: req.session.isAdmin,
    gasSettings,
    electricitySettings
  });
});

// Meter management routes
app.get('/api/meters', requireAuth, (req, res) => {
  const meters = dbAll('SELECT * FROM meters ORDER BY created_at DESC');
  res.json(meters);
});

// Settings API routes
app.put('/api/settings/:meter_type', requireAuth, (req, res) => {
  const { meter_type } = req.params;
  const { brennwert, zustandszahl, price_per_unit, base_price_per_year } = req.body;

  if (meter_type !== 'gas' && meter_type !== 'electricity') {
    return res.status(400).json({ success: false, error: 'Invalid meter type' });
  }

  try {
    dbRun(`
      UPDATE meter_type_settings
      SET brennwert = ?, zustandszahl = ?, price_per_unit = ?, base_price_per_year = ?
      WHERE meter_type = ?
    `, [
      brennwert || null,
      zustandszahl || null,
      price_per_unit || null,
      base_price_per_year || null,
      meter_type
    ]);

    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.post('/api/meters', requireAuth, (req, res) => {
  const { meter_type, meter_name, meter_number, previous_year_consumption, replaces_meter_id } = req.body;
  const unit = meter_type === 'electricity' ? 'kWh' : 'm³';

  try {
    dbRun(`
      INSERT INTO meters (meter_type, meter_name, meter_number, unit, previous_year_consumption, replaces_meter_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
      meter_type,
      meter_name,
      meter_number || '',
      unit,
      previous_year_consumption || null,
      replaces_meter_id || null
    ]);
    res.json({ success: true });
  } catch (error) {
    // Check for unique constraint violation
    if (error.message && error.message.includes('UNIQUE constraint failed')) {
      res.status(400).json({ success: false, error: 'A meter with this meter number already exists' });
    } else {
      res.status(400).json({ success: false, error: error.message });
    }
  }
});

app.put('/api/meters/:id', requireAuth, (req, res) => {
  const { meter_name, meter_number, previous_year_consumption, replaces_meter_id } = req.body;

  try {
    // Verify meter exists
    const meter = dbGet('SELECT * FROM meters WHERE id = ?', [req.params.id]);

    if (!meter) {
      return res.status(404).json({ success: false, error: 'Meter not found' });
    }

    dbRun(`
      UPDATE meters
      SET meter_name = ?, meter_number = ?, previous_year_consumption = ?, replaces_meter_id = ?
      WHERE id = ?
    `, [
      meter_name,
      meter_number || '',
      previous_year_consumption || null,
      replaces_meter_id || null,
      req.params.id
    ]);

    res.json({ success: true });
  } catch (error) {
    // Check for unique constraint violation
    if (error.message && error.message.includes('UNIQUE constraint failed')) {
      res.status(400).json({ success: false, error: 'A meter with this meter number already exists' });
    } else {
      res.status(400).json({ success: false, error: error.message });
    }
  }
});

app.delete('/api/meters/:id', requireAuth, (req, res) => {
  try {
    // Check if meter exists
    const meter = dbGet('SELECT * FROM meters WHERE id = ?', [req.params.id]);

    if (!meter) {
      return res.status(404).json({ success: false, error: 'Meter not found' });
    }

    // Delete meter (readings will be cascade deleted)
    dbRun('DELETE FROM meters WHERE id = ?', [req.params.id]);

    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

// Reading routes
app.post('/api/readings', requireAuth, (req, res) => {
  const { meter_id, reading_value, reading_date, notes } = req.body;

  try {
    // Verify meter exists
    const meter = dbGet('SELECT * FROM meters WHERE id = ?', [meter_id]);

    if (!meter) {
      return res.status(400).json({ success: false, error: 'Invalid meter' });
    }

    dbRun(`
      INSERT INTO meter_readings (meter_id, reading_value, reading_date, notes)
      VALUES (?, ?, ?, ?)
    `, [meter_id, reading_value, reading_date, notes || '']);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.get('/api/readings', requireAuth, (req, res) => {
  const { meter_id } = req.query;
  let query = `
    SELECT r.*, m.meter_name, m.meter_type, m.unit
    FROM meter_readings r
    JOIN meters m ON r.meter_id = m.id
  `;
  const params = [];

  if (meter_id) {
    query += ' WHERE r.meter_id = ?';
    params.push(meter_id);
  }

  query += ' ORDER BY r.reading_date DESC';
  const readings = dbAll(query, params);
  res.json(readings);
});

app.delete('/api/readings/:id', requireAuth, (req, res) => {
  try {
    // Check if reading exists
    const reading = dbGet('SELECT * FROM meter_readings WHERE id = ?', [req.params.id]);

    if (!reading) {
      return res.status(404).json({ success: false, error: 'Reading not found' });
    }

    dbRun('DELETE FROM meter_readings WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.get('/api/projection/:meter_id', requireAuth, (req, res) => {
  const { meter_id } = req.params;
  const currentYear = new Date().getFullYear();

  // Verify meter exists
  const meter = dbGet('SELECT * FROM meters WHERE id = ?', [meter_id]);

  if (!meter) {
    return res.status(404).json({ success: false, error: 'Meter not found' });
  }

  // Fetch settings for this meter type
  const settings = dbGet('SELECT * FROM meter_type_settings WHERE meter_type = ?', [meter.meter_type]) || {};

  // Build list of meter IDs to include (this meter + any it replaces)
  const meterChain = [parseInt(meter_id)];
  let currentMeterId = meter.replaces_meter_id;

  while (currentMeterId) {
    meterChain.push(currentMeterId);
    const replacedMeter = dbGet('SELECT replaces_meter_id FROM meters WHERE id = ?', [currentMeterId]);
    currentMeterId = replacedMeter ? replacedMeter.replaces_meter_id : null;
  }

  // Get readings for current year from all meters in the chain
  const placeholders = meterChain.map(() => '?').join(',');
  const readings = dbAll(`
    SELECT reading_value, reading_date, meter_id
    FROM meter_readings
    WHERE meter_id IN (${placeholders}) AND strftime('%Y', reading_date) = ?
    ORDER BY reading_date ASC
  `, [...meterChain, currentYear.toString()]);

  if (readings.length < 2) {
    return res.json({
      success: false,
      message: 'Need at least 2 readings in current year for projection'
    });
  }

  // Calculate consumption per meter (to handle meter replacements correctly)
  let totalConsumption = 0;
  const meterConsumptions = {};

  meterChain.forEach(meterId => {
    const meterReadings = readings.filter(r => r.meter_id === meterId);
    if (meterReadings.length >= 2) {
      const firstReading = meterReadings[0];
      const lastReading = meterReadings[meterReadings.length - 1];
      const consumption = lastReading.reading_value - firstReading.reading_value;
      meterConsumptions[meterId] = consumption;
      totalConsumption += consumption;
    }
  });

  // Calculate consumption and projection
  const firstReading = readings[0];
  const lastReading = readings[readings.length - 1];

  const firstDate = new Date(firstReading.reading_date);
  const lastDate = new Date(lastReading.reading_date);
  const daysPassed = (lastDate - firstDate) / (1000 * 60 * 60 * 24);

  if (daysPassed === 0) {
    return res.json({
      success: false,
      message: 'Readings must be on different dates'
    });
  }

  const consumption = totalConsumption;
  const dailyAverage = consumption / daysPassed;

  // Project to end of year
  const startOfYear = new Date(currentYear, 0, 1);
  const endOfYear = new Date(currentYear, 11, 31);
  const daysInYear = (endOfYear - startOfYear) / (1000 * 60 * 60 * 24) + 1;

  const projectedYearlyConsumption = dailyAverage * daysInYear;
  const daysRemainingInYear = (endOfYear - lastDate) / (1000 * 60 * 60 * 24);
  const projectedEndValue = lastReading.reading_value + (dailyAverage * daysRemainingInYear);

  // Calculate kWh values if gas meter with brennwert and zustandszahl
  let consumptionKwh = null;
  let dailyAverageKwh = null;
  let projectedYearlyKwh = null;
  let conversionFactor = null;

  if (meter.meter_type === 'gas' && settings.brennwert && settings.zustandszahl) {
    // Formula: kWh = m³ × Brennwert × Zustandszahl
    conversionFactor = settings.brennwert * settings.zustandszahl;
    consumptionKwh = consumption * conversionFactor;
    dailyAverageKwh = dailyAverage * conversionFactor;
    projectedYearlyKwh = projectedYearlyConsumption * conversionFactor;
  }

  // Calculate costs if price_per_unit is set
  let consumptionCost = null;
  let projectedYearlyCost = null;
  let projectedYearlyTotal = null;

  if (settings.price_per_unit) {
    // For gas with kWh conversion, use kWh values; otherwise use raw consumption
    const consumptionForCost = (meter.meter_type === 'gas' && consumptionKwh) ? consumptionKwh : consumption;
    const projectedForCost = (meter.meter_type === 'gas' && projectedYearlyKwh) ? projectedYearlyKwh : projectedYearlyConsumption;

    consumptionCost = consumptionForCost * settings.price_per_unit;
    projectedYearlyCost = projectedForCost * settings.price_per_unit;

    // Add base price if set
    if (settings.base_price_per_year) {
      projectedYearlyTotal = projectedYearlyCost + settings.base_price_per_year;
    }
  }

  // Calculate year-over-year comparison if previous year consumption is set
  let yearOverYearChange = null;
  let yearOverYearPercentage = null;
  let previousYearM3 = null;

  if (meter.previous_year_consumption) {
    const comparisonValue = (meter.meter_type === 'gas' && projectedYearlyKwh) ? projectedYearlyKwh : projectedYearlyConsumption;
    yearOverYearChange = comparisonValue - meter.previous_year_consumption;
    yearOverYearPercentage = ((yearOverYearChange / meter.previous_year_consumption) * 100).toFixed(1);

    // For gas meters with conversion, calculate m³ from kWh
    if (meter.meter_type === 'gas' && conversionFactor) {
      previousYearM3 = (meter.previous_year_consumption / conversionFactor).toFixed(3);
    }
  }

  res.json({
    success: true,
    meter_name: meter.meter_name,
    meter_type: meter.meter_type,
    unit: meter.unit,
    price_per_unit: settings.price_per_unit,
    base_price_per_year: settings.base_price_per_year,
    previous_year_consumption: meter.previous_year_consumption,
    brennwert: settings.brennwert,
    zustandszahl: settings.zustandszahl,
    conversion_factor: conversionFactor ? conversionFactor.toFixed(4) : null,
    currentYear,
    firstReading: {
      value: firstReading.reading_value,
      date: firstReading.reading_date
    },
    lastReading: {
      value: lastReading.reading_value,
      date: lastReading.reading_date
    },
    daysPassed,
    consumption,
    consumptionKwh: consumptionKwh ? consumptionKwh.toFixed(2) : null,
    consumptionCost: consumptionCost ? consumptionCost.toFixed(2) : null,
    dailyAverage: dailyAverage.toFixed(4),
    dailyAverageKwh: dailyAverageKwh ? dailyAverageKwh.toFixed(4) : null,
    projectedYearlyConsumption: projectedYearlyConsumption.toFixed(2),
    projectedYearlyKwh: projectedYearlyKwh ? projectedYearlyKwh.toFixed(2) : null,
    projectedYearlyCost: projectedYearlyCost ? projectedYearlyCost.toFixed(2) : null,
    projectedYearlyTotal: projectedYearlyTotal ? projectedYearlyTotal.toFixed(2) : null,
    projectedEndValue: projectedEndValue.toFixed(2),
    yearOverYearChange: yearOverYearChange ? yearOverYearChange.toFixed(2) : null,
    yearOverYearPercentage: yearOverYearPercentage,
    previousYearM3: previousYearM3,
    readingCount: readings.length
  });
});

// Admin routes
app.get('/admin', requireAdmin, (req, res) => {
  const users = dbAll('SELECT id, username, email, is_admin, created_at FROM users ORDER BY created_at DESC');
  res.render('admin', {
    username: req.session.username,
    isAdmin: req.session.isAdmin,
    users
  });
});

app.post('/admin/users', requireAdmin, (req, res) => {
  const { username, password, email, is_admin } = req.body;
  const hashedPassword = bcrypt.hashSync(password, 10);

  try {
    dbRun('INSERT INTO users (username, password, email, is_admin) VALUES (?, ?, ?, ?)',
      [username, hashedPassword, email || '', is_admin ? 1 : 0]);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.delete('/admin/users/:id', requireAdmin, (req, res) => {
  try {
    // Prevent deleting yourself
    if (parseInt(req.params.id) === req.session.userId) {
      return res.status(400).json({ success: false, error: 'Cannot delete your own account' });
    }

    dbRun('DELETE FROM users WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.put('/admin/users/:id/toggle-admin', requireAdmin, (req, res) => {
  try {
    const user = dbGet('SELECT is_admin FROM users WHERE id = ?', [req.params.id]);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const newAdminStatus = user.is_admin === 1 ? 0 : 1;
    dbRun('UPDATE users SET is_admin = ? WHERE id = ?', [newAdminStatus, req.params.id]);
    res.json({ success: true, is_admin: newAdminStatus });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

const PORT = process.env.PORT || 3001;

initDatabase().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Energy Tracker app running on http://0.0.0.0:${PORT}`);
    console.log(`Access from network: http://192.168.100.150:${PORT}`);
  });
}).catch(err => {
  console.error('Failed to initialize database:', err.message);
  process.exit(1);
});
