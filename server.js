const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database('battery_simulation.db');

const snapshotCache = new Map();
const SNAPSHOT_THRESHOLDS = {
  concChange: 0.01,
  stressChange: 0.05,
  minInterval: 50,
  maxInterval: 500
};

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS parameters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      charge_rate REAL NOT NULL,
      particle_radius REAL NOT NULL,
      diffusion_coefficient REAL NOT NULL,
      max_concentration REAL NOT NULL,
      partial_molar_volume REAL NOT NULL,
      youngs_modulus REAL NOT NULL,
      poissons_ratio REAL NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      parameter_id INTEGER,
      time_step INTEGER NOT NULL,
      concentration_data TEXT NOT NULL,
      stress_data TEXT NOT NULL,
      crack_data TEXT,
      average_concentration REAL,
      max_stress REAL,
      conc_change REAL,
      stress_change REAL,
      change_reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (parameter_id) REFERENCES parameters(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS snapshot_metadata (
      parameter_id INTEGER PRIMARY KEY,
      last_snapshot_time INTEGER,
      last_concentration_avg REAL,
      last_max_stress REAL,
      total_snapshots INTEGER DEFAULT 0,
      skipped_snapshots INTEGER DEFAULT 0
    )
  `);
});

app.post('/api/parameters', (req, res) => {
  const {
    charge_rate,
    particle_radius,
    diffusion_coefficient,
    max_concentration,
    partial_molar_volume,
    youngs_modulus,
    poissons_ratio
  } = req.body;

  const stmt = db.prepare(`
    INSERT INTO parameters (
      charge_rate, particle_radius, diffusion_coefficient,
      max_concentration, partial_molar_volume, youngs_modulus, poissons_ratio
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    charge_rate, particle_radius, diffusion_coefficient,
    max_concentration, partial_molar_volume, youngs_modulus, poissons_ratio,
    function(err) {
      if (err) {
        res.status(500).json({ error: err.message });
      } else {
        res.json({ id: this.lastID });
      }
    }
  );
});

app.get('/api/parameters', (req, res) => {
  db.all(
    'SELECT * FROM parameters ORDER BY created_at DESC LIMIT 10',
    (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
      } else {
        res.json(rows);
      }
    }
  );
});

app.get('/api/parameters/:id', (req, res) => {
  db.get(
    'SELECT * FROM parameters WHERE id = ?',
    [req.params.id],
    (err, row) => {
      if (err) {
        res.status(500).json({ error: err.message });
      } else if (row) {
        res.json(row);
      } else {
        res.status(404).json({ error: 'Parameter not found' });
      }
    }
  );
});

function calculateChanges(paramId, timeStep, avgConc, maxStress, maxConcentration) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT * FROM snapshot_metadata WHERE parameter_id = ?',
      [paramId],
      (err, metadata) => {
        if (err) return reject(err);
        
        let concChange = 0;
        let stressChange = 0;
        let timeSinceLast = Infinity;
        let lastSnapshotTime = 0;
        let shouldSave = true;
        let changeReason = 'initial';

        if (metadata) {
          lastSnapshotTime = metadata.last_snapshot_time || 0;
          timeSinceLast = timeStep - lastSnapshotTime;
          
          if (metadata.last_concentration_avg && maxConcentration) {
            concChange = Math.abs(avgConc - metadata.last_concentration_avg) / maxConcentration;
          }
          if (metadata.last_max_stress) {
            stressChange = Math.abs(maxStress - metadata.last_max_stress) / Math.max(metadata.last_max_stress, 1e-9);
          }

          shouldSave = false;
          changeReason = 'none';

          if (timeSinceLast >= SNAPSHOT_THRESHOLDS.maxInterval) {
            shouldSave = true;
            changeReason = 'max_interval';
          } else if (timeSinceLast >= SNAPSHOT_THRESHOLDS.minInterval) {
            if (concChange >= SNAPSHOT_THRESHOLDS.concChange) {
              shouldSave = true;
              changeReason = 'concentration';
            } else if (stressChange >= SNAPSHOT_THRESHOLDS.stressChange) {
              shouldSave = true;
              changeReason = 'stress';
            }
          }
        }

        resolve({
          shouldSave,
          concChange,
          stressChange,
          changeReason,
          timeSinceLast,
          lastSnapshotTime,
          metadata
        });
      }
    );
  });
}

function updateMetadata(paramId, timeStep, avgConc, maxStress, saved) {
  db.get('SELECT * FROM snapshot_metadata WHERE parameter_id = ?', [paramId], (err, row) => {
    if (err) return;
    
    if (row) {
      db.run(
        `UPDATE snapshot_metadata SET 
          last_snapshot_time = ?,
          last_concentration_avg = ?,
          last_max_stress = ?,
          total_snapshots = total_snapshots + ?,
          skipped_snapshots = skipped_snapshots + ?
        WHERE parameter_id = ?`,
        [timeStep, avgConc, maxStress, saved ? 1 : 0, saved ? 0 : 1, paramId]
      );
    } else {
      db.run(
        `INSERT INTO snapshot_metadata 
          (parameter_id, last_snapshot_time, last_concentration_avg, last_max_stress, total_snapshots, skipped_snapshots)
        VALUES (?, ?, ?, ?, ?, ?)`,
        [paramId, timeStep, avgConc, maxStress, saved ? 1 : 0, saved ? 0 : 1]
      );
    }
  });
}

app.post('/api/snapshots/check', async (req, res) => {
  try {
    const { parameter_id, time_step, average_concentration, max_stress, max_concentration } = req.body;
    
    const result = await calculateChanges(
      parameter_id, time_step, average_concentration, max_stress, max_concentration
    );
    
    res.json({
      shouldSave: result.shouldSave,
      concChange: result.concChange,
      stressChange: result.stressChange,
      changeReason: result.changeReason,
      timeSinceLast: result.timeSinceLast,
      thresholds: SNAPSHOT_THRESHOLDS
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/snapshots', async (req, res) => {
  const {
    parameter_id, time_step, concentration_data,
    stress_data, crack_data, average_concentration, max_stress,
    max_concentration, force_save
  } = req.body;

  try {
    const changeResult = await calculateChanges(
      parameter_id, time_step, average_concentration, max_stress, max_concentration || 3.5e4
    );

    const shouldSave = force_save || changeResult.shouldSave;

    if (!shouldSave) {
      updateMetadata(parameter_id, changeResult.lastSnapshotTime, average_concentration, max_stress, false);
      return res.json({ 
        saved: false, 
        reason: 'threshold_not_met',
        concChange: changeResult.concChange,
        stressChange: changeResult.stressChange
      });
    }

    const stmt = db.prepare(`
      INSERT INTO snapshots (
        parameter_id, time_step, concentration_data,
        stress_data, crack_data, average_concentration, max_stress,
        conc_change, stress_change, change_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      parameter_id, time_step,
      JSON.stringify(concentration_data),
      JSON.stringify(stress_data),
      crack_data ? JSON.stringify(crack_data) : null,
      average_concentration, max_stress,
      changeResult.concChange,
      changeResult.stressChange,
      changeResult.changeReason,
      function(err) {
        if (err) {
          res.status(500).json({ error: err.message });
        } else {
          updateMetadata(parameter_id, time_step, average_concentration, max_stress, true);
          res.json({ 
            id: this.lastID, 
            saved: true,
            changeReason: changeResult.changeReason,
            concChange: changeResult.concChange,
            stressChange: changeResult.stressChange
          });
        }
      }
    );
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/snapshots/:parameterId', (req, res) => {
  db.all(
    'SELECT * FROM snapshots WHERE parameter_id = ? ORDER BY time_step ASC',
    [req.params.parameterId],
    (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
      } else {
        const parsed = rows.map(s => ({
          ...s,
          concentration_data: JSON.parse(s.concentration_data),
          stress_data: JSON.parse(s.stress_data),
          crack_data: s.crack_data ? JSON.parse(s.crack_data) : null
        }));
        res.json(parsed);
      }
    }
  );
});

app.get('/api/snapshots/latest/:parameterId', (req, res) => {
  db.get(
    'SELECT * FROM snapshots WHERE parameter_id = ? ORDER BY time_step DESC LIMIT 1',
    [req.params.parameterId],
    (err, row) => {
      if (err) {
        res.status(500).json({ error: err.message });
      } else if (row) {
        res.json({
          ...row,
          concentration_data: JSON.parse(row.concentration_data),
          stress_data: JSON.parse(row.stress_data),
          crack_data: row.crack_data ? JSON.parse(row.crack_data) : null
        });
      } else {
        res.json(null);
      }
    }
  );
});

app.delete('/api/snapshots/:parameterId', (req, res) => {
  db.run(
    'DELETE FROM snapshots WHERE parameter_id = ?',
    [req.params.parameterId],
    function(err) {
      if (err) {
        res.status(500).json({ error: err.message });
      } else {
        res.json({ success: true });
      }
    }
  );
});

app.get('/api/snapshots/metadata/:parameterId', (req, res) => {
  db.get(
    'SELECT * FROM snapshot_metadata WHERE parameter_id = ?',
    [req.params.parameterId],
    (err, row) => {
      if (err) {
        res.status(500).json({ error: err.message });
      } else if (row) {
        res.json({
          ...row,
          storage_efficiency: row.total_snapshots + row.skipped_snapshots > 0
            ? (row.skipped_snapshots / (row.total_snapshots + row.skipped_snapshots) * 100)
            : 0
        });
      } else {
        res.json(null);
      }
    }
  );
});

app.get('/api/stats', (req, res) => {
  db.get('SELECT COUNT(*) as count FROM parameters', (err, paramResult) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    db.get('SELECT COUNT(*) as count FROM snapshots', (err, snapResult) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      db.get('SELECT SUM(total_snapshots) as saved, SUM(skipped_snapshots) as skipped FROM snapshot_metadata', (err, metaResult) => {
        if (err) {
          res.status(500).json({ error: err.message });
          return;
        }
        const totalAttempted = (metaResult.saved || 0) + (metaResult.skipped || 0);
        res.json({ 
          parameters: paramResult.count, 
          snapshots: snapResult.count,
          change_triggered: {
            saved: metaResult.saved || 0,
            skipped: metaResult.skipped || 0,
            efficiency: totalAttempted > 0 ? (metaResult.skipped / totalAttempted * 100).toFixed(1) : 0,
            thresholds: SNAPSHOT_THRESHOLDS
          }
        });
      });
    });
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`电池模拟服务器运行在 http://localhost:${PORT}`);
});
