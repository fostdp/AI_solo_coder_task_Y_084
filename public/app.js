class App {
  constructor() {
    this.simulation = new BatterySimulation();
    this.animationId = null;
    this.parameterId = null;
    this.simSpeed = 1;
    this.timeHistory = [];
    this.concHistory = [];
    this.surfaceConcHistory = [];
    this.stressHistory = [];
    this.lastSavedStep = 0;
    this.snapshotStats = { saved: 0, skipped: 0, efficiency: 0 };
    this.serverThrottles = { snapshotCheck: 100, lastCheck: 0 };
    
    this.displayOptions = {
      showConcentration: true,
      showStress: true,
      showCracks: true,
      showGrid: false
    };
    
    this.initCanvases();
    this.initEventListeners();
    this.loadStats();
    this.drawInitialState();
  }

  initCanvases() {
    this.concCanvas = document.getElementById('concentrationCanvas');
    this.concCtx = this.concCanvas.getContext('2d');
    
    this.stressCanvas = document.getElementById('stressCanvas');
    this.stressCtx = this.stressCanvas.getContext('2d');
    
    this.timeSeriesCanvas = document.getElementById('timeSeriesCanvas');
    this.timeSeriesCtx = this.timeSeriesCanvas.getContext('2d');
  }

  initEventListeners() {
    document.getElementById('chargeRate').addEventListener('input', (e) => {
      const value = parseFloat(e.target.value);
      document.getElementById('chargeRateValue').textContent = value.toFixed(1);
      this.simulation.setChargeRate(value);
    });

    document.getElementById('particleRadius').addEventListener('input', (e) => {
      const value = parseFloat(e.target.value);
      document.getElementById('particleRadiusValue').textContent = value.toFixed(1);
      this.simulation.setParticleRadius(value);
    });

    document.getElementById('gridPoints').addEventListener('input', (e) => {
      const value = parseInt(e.target.value);
      document.getElementById('gridPointsValue').textContent = value;
      this.simulation.setGridPoints(value);
    });

    document.getElementById('simSpeed').addEventListener('input', (e) => {
      this.simSpeed = parseFloat(e.target.value);
      document.getElementById('simSpeedValue').textContent = this.simSpeed.toFixed(1);
    });

    document.getElementById('startBtn').addEventListener('click', () => this.start());
    document.getElementById('pauseBtn').addEventListener('click', () => this.pause());
    document.getElementById('resetBtn').addEventListener('click', () => this.reset());
    document.getElementById('saveParamsBtn').addEventListener('click', () => this.saveParameters());
    document.getElementById('loadParamsBtn').addEventListener('click', () => this.loadParameters());

    document.getElementById('showConcentration').addEventListener('change', (e) => {
      this.displayOptions.showConcentration = e.target.checked;
    });
    document.getElementById('showStress').addEventListener('change', (e) => {
      this.displayOptions.showStress = e.target.checked;
    });
    document.getElementById('showCracks').addEventListener('change', (e) => {
      this.displayOptions.showCracks = e.target.checked;
    });
    document.getElementById('showGrid').addEventListener('change', (e) => {
      this.displayOptions.showGrid = e.target.checked;
    });

    const modal = document.getElementById('historyModal');
    const closeBtn = document.querySelector('.close');
    closeBtn.addEventListener('click', () => {
      modal.classList.remove('show');
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.classList.remove('show');
      }
    });
  }

  async start() {
    document.getElementById('startBtn').disabled = true;
    document.getElementById('pauseBtn').disabled = false;
    this.simulation.isRunning = true;
    this.animate();
  }

  pause() {
    document.getElementById('startBtn').disabled = false;
    document.getElementById('pauseBtn').disabled = true;
    this.simulation.isRunning = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  reset() {
    this.pause();
    this.simulation.reset();
    this.timeHistory = [];
    this.concHistory = [];
    this.surfaceConcHistory = [];
    this.stressHistory = [];
    this.parameterId = null;
    this.lastSavedStep = 0;
    this.updateUI();
    this.draw();
  }

  async animate() {
    if (!this.simulation.isRunning) return;

    const stepsPerFrame = Math.max(1, Math.floor(this.simSpeed * 2));
    for (let i = 0; i < stepsPerFrame; i++) {
      this.simulation.step();
      
      if (this.simulation.timeStep % 50 === 0) {
        this.recordHistory();
      }
    }

    this.updateUI();
    this.draw();
    
    if (this.parameterId && this.simulation.timeStep - this.serverThrottles.lastCheck >= 50) {
      this.serverThrottles.lastCheck = this.simulation.timeStep;
      await this.checkAndSaveSnapshot();
    }

    this.animationId = requestAnimationFrame(() => this.animate());
  }

  async checkAndSaveSnapshot() {
    try {
      const state = this.simulation.getState();
      
      const checkResponse = await fetch('/api/snapshots/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parameter_id: this.parameterId,
          time_step: state.timeStep,
          average_concentration: state.averageConcentration,
          max_stress: state.maxStress,
          max_concentration: this.simulation.maxConcentration
        })
      });
      
      const checkResult = await checkResponse.json();
      
      if (checkResult.shouldSave) {
        await this.saveSnapshot(checkResult);
        this.simulation.saveCurrentState();
        this.lastSavedStep = state.timeStep;
      }
    } catch (err) {
      console.warn('快照检查失败:', err);
    }
  }

  recordHistory() {
    const state = this.simulation.getState();
    this.timeHistory.push(state.simulationTime);
    this.concHistory.push(state.averageConcentration);
    this.surfaceConcHistory.push(state.surfaceConcentration);
    this.stressHistory.push(state.maxStress);
    
    if (this.timeHistory.length > 200) {
      this.timeHistory.shift();
      this.concHistory.shift();
      this.surfaceConcHistory.shift();
      this.stressHistory.shift();
    }
  }

  updateUI() {
    const state = this.simulation.getState();
    
    document.getElementById('timeStep').textContent = state.timeStep;
    document.getElementById('simTime').textContent = state.simulationTime.toFixed(4) + ' s';
    document.getElementById('avgConc').textContent = (state.averageConcentration / 1e4).toFixed(3);
    document.getElementById('surfaceConc').textContent = (state.surfaceConcentration / 1e4).toFixed(3);
    document.getElementById('maxStress').textContent = (state.maxStress / 1e6).toFixed(3) + ' MPa';
    document.getElementById('soc').textContent = state.soc.toFixed(1) + '%';
  }

  draw() {
    this.drawConcentration();
    this.drawStress();
    this.drawTimeSeries();
  }

  drawInitialState() {
    this.updateUI();
    this.draw();
  }

  drawConcentration() {
    const ctx = this.concCtx;
    const canvas = this.concCanvas;
    const width = canvas.width;
    const height = canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;
    const maxRadius = Math.min(width, height) * 0.45;
    
    const state = this.simulation.getState();
    const particleRadius = state.particleRadius;
    const concentration = state.concentration;
    const maxConc = this.simulation.maxConcentration;
    
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, width, height);
    
    const gridPoints = concentration.length;
    
    if (this.displayOptions.showConcentration) {
      for (let ring = gridPoints - 1; ring >= 0; ring--) {
        const rNorm = ring / (gridPoints - 1);
        const radius = rNorm * maxRadius;
        const conc = concentration[ring];
        const color = this.getConcentrationColor(conc / maxConc);
        
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
      }
    }
    
    if (this.displayOptions.showGrid) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      
      for (let i = 0; i < gridPoints; i += 5) {
        const r = (i / (gridPoints - 1)) * maxRadius;
        ctx.beginPath();
        ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      
      const radialLines = 16;
      for (let i = 0; i < radialLines; i++) {
        const angle = (i / radialLines) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.lineTo(
          centerX + Math.cos(angle) * maxRadius,
          centerY + Math.sin(angle) * maxRadius
        );
        ctx.stroke();
      }
    }
    
    if (this.displayOptions.showCracks && state.cracks.length > 0) {
      state.cracks.forEach(crack => {
        const startR = (crack.radius / particleRadius) * maxRadius;
        const endR = Math.min(
          ((crack.radius + crack.length) / particleRadius) * maxRadius,
          maxRadius
        );
        
        const x1 = centerX + Math.cos(crack.angle) * startR;
        const y1 = centerY + Math.sin(crack.angle) * startR;
        const x2 = centerX + Math.cos(crack.angle) * endR;
        const y2 = centerY + Math.sin(crack.angle) * endR;
        
        const severity = Math.min(crack.severity, 1);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = `rgba(255, ${Math.floor(100 * (1 - severity))}, 0, ${0.5 + severity * 0.5})`;
        ctx.lineWidth = 1 + severity * 3;
        ctx.stroke();
        
        const branchAngle = crack.angle + (Math.random() - 0.5) * 0.5;
        const branchLength = crack.length * 0.3 * severity;
        if (branchLength > 0) {
          const x3 = x2 + Math.cos(branchAngle) * (branchLength / particleRadius) * maxRadius;
          const y3 = y2 + Math.sin(branchAngle) * (branchLength / particleRadius) * maxRadius;
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x3, y3);
          ctx.strokeStyle = `rgba(255, 150, 0, ${severity * 0.7})`;
          ctx.lineWidth = 1 + severity * 2;
          ctx.stroke();
        }
      });
    }
    
    ctx.beginPath();
    ctx.arc(centerX, centerY, maxRadius, 0, Math.PI * 2);
    ctx.strokeStyle = '#4facfe';
    ctx.lineWidth = 3;
    ctx.stroke();
    
    ctx.fillStyle = '#4facfe';
    ctx.font = '14px monospace';
    ctx.fillText(`r = ${(particleRadius * 1e6).toFixed(1)} μm`, 20, height - 20);
    ctx.fillText(`C-rate = ${this.simulation.chargeRate.toFixed(1)}C`, 20, height - 40);
  }

  getConcentrationColor(normalizedConc) {
    const t = Math.max(0, Math.min(1, normalizedConc));
    
    const colors = [
      { pos: 0.0, r: 0, g: 0, b: 51 },
      { pos: 0.1, r: 0, g: 0, b: 102 },
      { pos: 0.2, r: 0, g: 0, b: 170 },
      { pos: 0.35, r: 0, g: 68, b: 255 },
      { pos: 0.5, r: 0, g: 170, b: 0 },
      { pos: 0.65, r: 255, g: 255, b: 0 },
      { pos: 0.8, r: 255, g: 136, b: 0 },
      { pos: 0.9, r: 255, g: 68, b: 0 },
      { pos: 1.0, r: 255, g: 0, b: 0 }
    ];
    
    for (let i = 0; i < colors.length - 1; i++) {
      if (t >= colors[i].pos && t <= colors[i + 1].pos) {
        const range = colors[i + 1].pos - colors[i].pos;
        const localT = (t - colors[i].pos) / range;
        const r = Math.round(colors[i].r + (colors[i + 1].r - colors[i].r) * localT);
        const g = Math.round(colors[i].g + (colors[i + 1].g - colors[i].g) * localT);
        const b = Math.round(colors[i].b + (colors[i + 1].b - colors[i].b) * localT);
        return `rgb(${r}, ${g}, ${b})`;
      }
    }
    
    return 'rgb(255, 0, 0)';
  }

  drawStress() {
    const ctx = this.stressCtx;
    const canvas = this.stressCanvas;
    const width = canvas.width;
    const height = canvas.height;
    const padding = { top: 40, right: 40, bottom: 50, left: 70 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    
    const state = this.simulation.getState();
    const stressRadial = state.stressRadial;
    const stressHoop = state.stressHoop;
    const radialPositions = state.radialPositions;
    const particleRadius = state.particleRadius;
    
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, width, height);
    
    let maxStress = 0;
    for (let i = 0; i < stressRadial.length; i++) {
      maxStress = Math.max(maxStress, Math.abs(stressRadial[i]), Math.abs(stressHoop[i]));
    }
    maxStress = Math.max(maxStress * 1.1, 1e6);
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1;
    
    ctx.beginPath();
    ctx.moveTo(padding.left, padding.top);
    ctx.lineTo(padding.left, height - padding.bottom);
    ctx.lineTo(width - padding.right, height - padding.bottom);
    ctx.stroke();
    
    for (let i = 0; i <= 5; i++) {
      const y = padding.top + (i / 5) * plotHeight;
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.stroke();
      
      const stressValue = (maxStress / 1e6) * (1 - i / 5);
      ctx.fillStyle = '#a0a0a0';
      ctx.font = '12px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(stressValue.toFixed(1), padding.left - 10, y + 4);
    }
    
    for (let i = 0; i <= 5; i++) {
      const x = padding.left + (i / 5) * plotWidth;
      ctx.beginPath();
      ctx.moveTo(x, height - padding.bottom);
      ctx.lineTo(x, height - padding.bottom + 5);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.stroke();
      
      const radiusValue = (particleRadius * 1e6) * (i / 5);
      ctx.fillStyle = '#a0a0a0';
      ctx.font = '12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(radiusValue.toFixed(1), x, height - padding.bottom + 20);
    }
    
    ctx.fillStyle = '#ffffff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('径向位置 (μm)', width / 2, height - 15);
    
    ctx.save();
    ctx.translate(20, height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('应力 (MPa)', 0, 0);
    ctx.restore();
    
    if (this.displayOptions.showStress) {
      ctx.beginPath();
      for (let i = 0; i < stressRadial.length; i++) {
        const x = padding.left + (radialPositions[i] / particleRadius) * plotWidth;
        const y = padding.top + (1 - stressRadial[i] / maxStress) * plotHeight;
        
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = '#4facfe';
      ctx.lineWidth = 2;
      ctx.stroke();
      
      ctx.beginPath();
      for (let i = 0; i < stressHoop.length; i++) {
        const x = padding.left + (radialPositions[i] / particleRadius) * plotWidth;
        const y = padding.top + (1 - stressHoop[i] / maxStress) * plotHeight;
        
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    
    const legendY = 15;
    ctx.fillStyle = '#4facfe';
    ctx.fillRect(padding.left, legendY, 20, 15);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('径向应力', padding.left + 25, legendY + 12);
    
    ctx.fillStyle = '#ff6b6b';
    ctx.fillRect(padding.left + 120, legendY, 20, 15);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('环向应力', padding.left + 145, legendY + 12);
  }

  drawTimeSeries() {
    const ctx = this.timeSeriesCtx;
    const canvas = this.timeSeriesCanvas;
    const width = canvas.width;
    const height = canvas.height;
    const padding = { top: 40, right: 40, bottom: 50, left: 70 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, width, height);
    
    if (this.timeHistory.length < 2) return;
    
    const maxTime = Math.max(this.timeHistory[this.timeHistory.length - 1] * 1.1, 0.01);
    const maxConc = this.simulation.maxConcentration * 1.1;
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 1;
    
    ctx.beginPath();
    ctx.moveTo(padding.left, padding.top);
    ctx.lineTo(padding.left, height - padding.bottom);
    ctx.lineTo(width - padding.right, height - padding.bottom);
    ctx.stroke();
    
    for (let i = 0; i <= 5; i++) {
      const y = padding.top + (i / 5) * plotHeight;
      ctx.beginPath();
      ctx.moveTo(padding.left, y);
      ctx.lineTo(width - padding.right, y);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.stroke();
      
      const concValue = (maxConc / 1e4) * (1 - i / 5);
      ctx.fillStyle = '#a0a0a0';
      ctx.font = '12px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(concValue.toFixed(2), padding.left - 10, y + 4);
    }
    
    for (let i = 0; i <= 5; i++) {
      const x = padding.left + (i / 5) * plotWidth;
      ctx.beginPath();
      ctx.moveTo(x, height - padding.bottom);
      ctx.lineTo(x, height - padding.bottom + 5);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.stroke();
      
      const timeValue = maxTime * (i / 5);
      ctx.fillStyle = '#a0a0a0';
      ctx.font = '12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(timeValue.toFixed(3), x, height - padding.bottom + 20);
    }
    
    ctx.fillStyle = '#ffffff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('时间 (s)', width / 2, height - 15);
    
    ctx.save();
    ctx.translate(20, height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('浓度 (×10⁴ mol/m³)', 0, 0);
    ctx.restore();
    
    ctx.beginPath();
    for (let i = 0; i < this.concHistory.length; i++) {
      const x = padding.left + (this.timeHistory[i] / maxTime) * plotWidth;
      const y = padding.top + (1 - this.concHistory[i] / maxConc) * plotHeight;
      
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = '#00f2fe';
    ctx.lineWidth = 2;
    ctx.stroke();
    
    ctx.beginPath();
    for (let i = 0; i < this.surfaceConcHistory.length; i++) {
      const x = padding.left + (this.timeHistory[i] / maxTime) * plotWidth;
      const y = padding.top + (1 - this.surfaceConcHistory[i] / maxConc) * plotHeight;
      
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.strokeStyle = '#ffd700';
    ctx.lineWidth = 2;
    ctx.stroke();
    
    const legendY = 15;
    ctx.fillStyle = '#00f2fe';
    ctx.fillRect(padding.left, legendY, 20, 15);
    ctx.fillStyle = '#ffffff';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('平均浓度', padding.left + 25, legendY + 12);
    
    ctx.fillStyle = '#ffd700';
    ctx.fillRect(padding.left + 120, legendY, 20, 15);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('表面浓度', padding.left + 145, legendY + 12);
  }

  async saveParameters() {
    const params = {
      charge_rate: this.simulation.chargeRate,
      particle_radius: this.simulation.particleRadius * 1e6,
      diffusion_coefficient: this.simulation.diffusionCoefficient,
      max_concentration: this.simulation.maxConcentration,
      partial_molar_volume: this.simulation.partialMolarVolume,
      youngs_modulus: this.simulation.youngsModulus,
      poissons_ratio: this.simulation.poissonsRatio
    };

    try {
      const response = await fetch('/api/parameters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params)
      });
      
      const data = await response.json();
      this.parameterId = data.id;
      alert(`参数已保存！ID: ${data.id}`);
    } catch (error) {
      console.error('保存参数失败:', error);
      alert('保存参数失败，请检查服务器连接');
    }
  }

  async loadParameters() {
    try {
      const response = await fetch('/api/parameters');
      const params = await response.json();
      
      const historyList = document.getElementById('historyList');
      historyList.innerHTML = '';
      
      if (params.length === 0) {
        historyList.innerHTML = '<p style="color: #a0a0a0;">暂无历史记录</p>';
      } else {
        params.forEach((param, index) => {
          const item = document.createElement('div');
          item.className = 'history-item';
          item.innerHTML = `
            <div class="history-item-header">
              <span class="history-item-title">参数组 #${param.id}</span>
              <span class="history-item-date">${new Date(param.created_at).toLocaleString()}</span>
            </div>
            <div class="history-item-params">
              <span>充电倍率: <strong>${param.charge_rate.toFixed(1)}C</strong></span>
              <span>颗粒半径: <strong>${param.particle_radius.toFixed(1)}μm</strong></span>
              <span>扩散系数: <strong>${(param.diffusion_coefficient * 1e12).toFixed(1)}e-12</strong></span>
              <span>最大浓度: <strong>${(param.max_concentration / 1e4).toFixed(1)}e4</strong></span>
            </div>
          `;
          
          item.addEventListener('click', () => {
            this.applyParameters(param);
            document.getElementById('historyModal').classList.remove('show');
          });
          
          historyList.appendChild(item);
        });
      }
      
      document.getElementById('historyModal').classList.add('show');
    } catch (error) {
      console.error('加载参数失败:', error);
      alert('加载参数失败，请检查服务器连接');
    }
  }

  applyParameters(param) {
    this.parameterId = param.id;
    
    document.getElementById('chargeRate').value = param.charge_rate;
    document.getElementById('chargeRateValue').textContent = param.charge_rate.toFixed(1);
    this.simulation.setChargeRate(param.charge_rate);
    
    document.getElementById('particleRadius').value = param.particle_radius;
    document.getElementById('particleRadiusValue').textContent = param.particle_radius.toFixed(1);
    this.simulation.setParticleRadius(param.particle_radius);
    
    this.simulation.diffusionCoefficient = param.diffusion_coefficient;
    this.simulation.maxConcentration = param.max_concentration;
    this.simulation.partialMolarVolume = param.partial_molar_volume;
    this.simulation.youngsModulus = param.youngs_modulus;
    this.simulation.poissonsRatio = param.poissons_ratio;
    
    this.updateParamDisplay();
    this.reset();
  }

  updateParamDisplay() {
    document.getElementById('diffusionCoeff').textContent = 
      (this.simulation.diffusionCoefficient * 1e12).toFixed(1) + 'e-12 m²/s';
    document.getElementById('maxConc').textContent = 
      (this.simulation.maxConcentration / 1e4).toFixed(1) + 'e4 mol/m³';
    document.getElementById('partialMolarVol').textContent = 
      (this.simulation.partialMolarVolume * 1e6).toFixed(1) + 'e-6 m³/mol';
    document.getElementById('youngsMod').textContent = 
      (this.simulation.youngsModulus / 1e9).toFixed(1) + ' GPa';
    document.getElementById('poissonsRatio').textContent = 
      this.simulation.poissonsRatio.toFixed(1);
  }

  async loadStats() {
    try {
      const response = await fetch('/api/stats');
      const stats = await response.json();
      if (stats.change_triggered) {
        this.snapshotStats = {
          saved: stats.change_triggered.saved,
          skipped: stats.change_triggered.skipped,
          efficiency: parseFloat(stats.change_triggered.efficiency)
        };
        this.updateStatsDisplay();
      }
    } catch (err) {
      console.warn('加载统计数据失败:', err);
    }
  }

  updateStatsDisplay() {
    const el = document.getElementById('storageEfficiency');
    if (el) {
      el.textContent = `存储效率: 已保存 ${this.snapshotStats.saved}, 已跳过 ${this.snapshotStats.skipped}, 节省 ${this.snapshotStats.efficiency.toFixed(1)}%`;
    }
  }

  async saveSnapshot(checkResult = null) {
    if (!this.parameterId) return;
    
    const state = this.simulation.getState();
    const snapshot = {
      parameter_id: this.parameterId,
      time_step: state.timeStep,
      concentration_data: state.concentration,
      stress_data: {
        radial: state.stressRadial,
        hoop: state.stressHoop
      },
      crack_data: state.cracks,
      average_concentration: state.averageConcentration,
      max_stress: state.maxStress,
      max_concentration: this.simulation.maxConcentration
    };

    try {
      const response = await fetch('/api/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot)
      });
      
      const result = await response.json();
      
      if (result.saved) {
        this.snapshotStats.saved++;
        if (checkResult) {
          console.log(`快照已保存 [${result.changeReason}]: 浓度变化 ${(checkResult.concChange * 100).toFixed(2)}%, 应力变化 ${(checkResult.stressChange * 100).toFixed(2)}%`);
        }
      } else {
        this.snapshotStats.skipped++;
      }
      
      const total = this.snapshotStats.saved + this.snapshotStats.skipped;
      this.snapshotStats.efficiency = total > 0 ? (this.snapshotStats.skipped / total * 100) : 0;
      
    } catch (error) {
      console.error('保存快照失败:', error);
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  window.app = new App();
});
