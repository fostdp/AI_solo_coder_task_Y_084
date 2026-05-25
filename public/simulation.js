class BatterySimulation {
  constructor(options = {}) {
    this.gridPoints = options.gridPoints || 100;
    this.particleRadius = options.particleRadius || 5e-6;
    this.chargeRate = options.chargeRate || 1.0;
    this.diffusionCoefficient = options.diffusionCoefficient || 1.0e-12;
    this.maxConcentration = options.maxConcentration || 3.5e4;
    this.partialMolarVolume = options.partialMolarVolume || 3.0e-6;
    this.youngsModulus = options.youngsModulus || 10e9;
    this.poissonsRatio = options.poissonsRatio || 0.3;
    this.fractureToughness = options.fractureToughness || 1.0e6;
    this.temperature = options.temperature || 298.0;
    this.couplingStrength = options.couplingStrength !== undefined ? options.couplingStrength : 1.0;
    
    this.gasConstant = 8.314;
    this.timeStep = 0;
    this.simulationTime = 0;
    this.isRunning = false;
    
    this.initializeGrid();
  }

  initializeGrid() {
    this.concentration = new Float32Array(this.gridPoints);
    this.stressRadial = new Float32Array(this.gridPoints);
    this.stressHoop = new Float32Array(this.gridPoints);
    this.cracks = [];
    this.crackHistory = [];
    this.lastSavedState = null;
    
    this.radialPositions = new Float32Array(this.gridPoints);
    for (let i = 0; i < this.gridPoints; i++) {
      this.radialPositions[i] = (i / (this.gridPoints - 1)) * this.particleRadius;
    }
    
    this.dr = this.particleRadius / (this.gridPoints - 1);
    this.calculateStableDt();
    this.solveInitialEquilibrium();
  }

  solveInitialEquilibrium(maxIterations = 50, tolerance = 1e-10) {
    const initialConc = this.maxConcentration * 0.3;
    const targetSOC = 0.3;
    
    for (let i = 0; i < this.gridPoints; i++) {
      this.concentration[i] = initialConc;
      this.stressRadial[i] = 0;
      this.stressHoop[i] = 0;
    }
    
    this.calculateStress();
    
    const avgConc = this.getAverageConcentration();
    const targetConc = targetSOC * this.maxConcentration;
    
    if (Math.abs(avgConc - targetConc) > 1e-6) {
      const correction = targetConc - avgConc;
      for (let i = 0; i < this.gridPoints; i++) {
        this.concentration[i] += correction;
        this.concentration[i] = Math.max(0, Math.min(this.maxConcentration, this.concentration[i]));
      }
    }
    
    this.calculateStress();
    
    let maxResidual = Infinity;
    let iteration = 0;
    
    while (maxResidual > tolerance && iteration < maxIterations) {
      maxResidual = 0;
      const residual = new Float32Array(this.gridPoints);
      
      for (let i = 1; i < this.gridPoints - 1; i++) {
        const r = this.radialPositions[i];
        const c = this.concentration[i];
        const cLeft = this.concentration[i - 1];
        const cRight = this.concentration[i + 1];
        
        const d2cdr2 = (cRight - 2 * c + cLeft) / (this.dr * this.dr);
        const dcdr = (cRight - cLeft) / (2 * this.dr);
        
        residual[i] = d2cdr2 + (2 / r) * dcdr;
        maxResidual = Math.max(maxResidual, Math.abs(residual[i]));
      }
      
      if (maxResidual < tolerance) break;
      
      const omega = 0.5;
      for (let i = 1; i < this.gridPoints - 1; i++) {
        const correction = omega * residual[i] * this.dr * this.dr / 2;
        this.concentration[i] -= correction;
        this.concentration[i] = Math.max(0, Math.min(this.maxConcentration, this.concentration[i]));
      }
      
      this.concentration[0] = this.concentration[1];
      this.concentration[this.gridPoints - 1] = this.concentration[this.gridPoints - 2];
      
      this.calculateStress();
      iteration++;
    }
    
    const finalConc = this.getAverageConcentration();
    const totalLi = finalConc * (4/3) * Math.PI * Math.pow(this.particleRadius, 3);
    const targetLi = targetConc * (4/3) * Math.PI * Math.pow(this.particleRadius, 3);
    const liError = Math.abs(totalLi - targetLi) / targetLi;
    
    if (liError > 0.01) {
      const scale = targetConc / finalConc;
      for (let i = 0; i < this.gridPoints; i++) {
        this.concentration[i] *= scale;
        this.concentration[i] = Math.max(0, Math.min(this.maxConcentration, this.concentration[i]));
      }
      this.calculateStress();
    }
    
    return {
      iterations: iteration,
      residual: maxResidual,
      converged: maxResidual < tolerance
    };
  }

  calculateStableDt() {
    const fourierLimit = 0.4;
    this.dt = fourierLimit * (this.dr * this.dr) / this.diffusionCoefficient;
  }

  setChargeRate(rate) {
    this.chargeRate = rate;
  }

  setParticleRadius(radius) {
    this.particleRadius = radius * 1e-6;
    this.dr = this.particleRadius / (this.gridPoints - 1);
    this.calculateStableDt();
    for (let i = 0; i < this.gridPoints; i++) {
      this.radialPositions[i] = (i / (this.gridPoints - 1)) * this.particleRadius;
    }
  }

  setGridPoints(points) {
    this.gridPoints = points;
    this.initializeGrid();
  }

  getSurfaceFlux() {
    const theoreticalCapacity = this.maxConcentration * this.partialMolarVolume;
    const oneCRate = theoreticalCapacity / 3600;
    return this.chargeRate * oneCRate;
  }

  solveDiffusion() {
    const D = this.diffusionCoefficient;
    const dt = this.dt;
    const dr = this.dr;
    const n = this.gridPoints;
    
    const newConc = new Float32Array(n);
    const flux = this.getSurfaceFlux();
    
    if (Math.abs(flux) < 1e-15) {
      for (let i = 0; i < n; i++) {
        newConc[i] = this.concentration[i];
      }
      this.concentration = newConc;
      return;
    }
    
    for (let i = 1; i < n - 1; i++) {
      const r = this.radialPositions[i];
      const c = this.concentration[i];
      const cLeft = this.concentration[i - 1];
      const cRight = this.concentration[i + 1];
      
      const d2cdr2 = (cRight - 2 * c + cLeft) / (dr * dr);
      const dcdr = (cRight - cLeft) / (2 * dr);
      
      newConc[i] = c + D * dt * (d2cdr2 + (2 / r) * dcdr);
    }
    
    const dcdr_center = (this.concentration[2] - this.concentration[0]) / (2 * dr);
    const d2cdr2_center = (this.concentration[2] - 2 * this.concentration[1] + this.concentration[0]) / (dr * dr);
    newConc[0] = this.concentration[0] + D * dt * (3 * d2cdr2_center);
    newConc[0] = Math.max(0, Math.min(this.maxConcentration, newConc[0]));
    
    const surfaceGrad = flux / D;
    newConc[n - 1] = this.concentration[n - 2] + surfaceGrad * dr;
    
    for (let i = 0; i < n; i++) {
      newConc[i] = Math.max(0, Math.min(this.maxConcentration, newConc[i]));
    }
    
    this.concentration = newConc;
  }

  calculateStress() {
    const E = this.youngsModulus;
    const nu = this.poissonsRatio;
    const Omega = this.partialMolarVolume;
    const alpha = Omega / 3;
    const n = this.gridPoints;
    const R = this.particleRadius;
    const R3 = R * R * R;
    
    const initialConc = this.maxConcentration * 0.3;
    
    const fullIntegral = this.integrateConcentration(0, n - 1);
    const avgConcFull = fullIntegral * 3 / R3;
    
    const partialIntegrals = new Float32Array(n);
    let cumulative = 0;
    for (let i = 0; i < n; i++) {
      const rj = this.radialPositions[i];
      cumulative += (this.concentration[i] - initialConc) * rj * rj * this.dr;
      partialIntegrals[i] = cumulative;
    }
    
    const preFactor = E * alpha / (1 - nu);
    
    for (let i = 0; i < n; i++) {
      const r = this.radialPositions[i];
      const localConc = this.concentration[i];
      const deltaConc = localConc - initialConc;
      
      if (i === 0 || r < this.dr * 0.5) {
        this.stressRadial[i] = 0;
        this.stressHoop[i] = 0;
        continue;
      }
      
      const r3 = r * r * r;
      const I_r = partialIntegrals[i];
      const avgDeltaConcPartial = I_r * 3 / r3;
      const avgDeltaConcFull = (avgConcFull - initialConc);
      
      this.stressRadial[i] = preFactor * (avgDeltaConcPartial - deltaConc);
      this.stressHoop[i] = preFactor * (avgDeltaConcFull + 0.5 * avgDeltaConcPartial - deltaConc);
      
      if (Math.abs(this.stressRadial[i]) > 1e9) this.stressRadial[i] = 0;
      if (Math.abs(this.stressHoop[i]) > 1e9) this.stressHoop[i] = 0;
    }
  }

  integrateConcentration(start, end) {
    let sum = 0;
    for (let i = start; i <= end; i++) {
      const r = this.radialPositions[i];
      sum += this.concentration[i] * r * r * this.dr;
    }
    return sum;
  }

  calculateHydrostaticPressure() {
    const hydrostatic = new Float32Array(this.gridPoints);
    for (let i = 0; i < this.gridPoints; i++) {
      hydrostatic[i] = (this.stressRadial[i] + 2 * this.stressHoop[i]) / 3;
    }
    return hydrostatic;
  }

  calculateChemicalPotentialGradient() {
    const R = this.gasConstant;
    const T = this.temperature;
    const Omega = this.partialMolarVolume;
    const n = this.gridPoints;
    const dr = this.dr;
    
    const muGrad = new Float32Array(n);
    const hydrostatic = this.calculateHydrostaticPressure();
    
    for (let i = 1; i < n - 1; i++) {
      const c = this.concentration[i];
      const cLeft = this.concentration[i - 1];
      const cRight = this.concentration[i + 1];
      
      const dcdr = (cRight - cLeft) / (2 * dr);
      
      const p = hydrostatic[i];
      const pLeft = hydrostatic[i - 1];
      const pRight = hydrostatic[i + 1];
      const dpdr = (pRight - pLeft) / (2 * dr);
      
      const dlncdr = c > 1e-10 ? dcdr / c : 0;
      
      muGrad[i] = R * T * dlncdr + Omega * dpdr;
      muGrad[i] *= this.couplingStrength;
    }
    
    muGrad[0] = 0;
    muGrad[n - 1] = muGrad[n - 2];
    
    return muGrad;
  }

  solveCoupledDiffusionStress(maxIterations = 3, tolerance = 1e-8) {
    const D = this.diffusionCoefficient;
    const dt = this.dt;
    const dr = this.dr;
    const n = this.gridPoints;
    const R = this.particleRadius;
    const flux = this.getSurfaceFlux();
    
    if (Math.abs(flux) < 1e-15) {
      return;
    }
    
    let iterConcentration = new Float32Array(this.concentration);
    let converged = false;
    
    for (let iter = 0; iter < maxIterations && !converged; iter++) {
      const prevIter = new Float32Array(iterConcentration);
      
      this.concentration = iterConcentration;
      this.calculateStress();
      
      const muGrad = this.calculateChemicalPotentialGradient();
      const newConc = new Float32Array(n);
      
      for (let i = 1; i < n - 1; i++) {
        const r = this.radialPositions[i];
        const c = iterConcentration[i];
        const cLeft = iterConcentration[i - 1];
        const cRight = iterConcentration[i + 1];
        
        const d2cdr2 = (cRight - 2 * c + cLeft) / (dr * dr);
        const dcdr = (cRight - cLeft) / (2 * dr);
        
        const muGradI = muGrad[i];
        const muGradLeft = muGrad[i - 1];
        const muGradRight = muGrad[i + 1];
        const dmuGradDr = (muGradRight - muGradLeft) / (2 * dr);
        
        const RT = this.gasConstant * this.temperature;
        const mobility = D / RT;
        
        const fluxConc = -D * (dcdr + (2 / r) * c * dr / 2);
        const fluxChem = -mobility * c * dmuGradDr * dr / 2;
        
        const divDiff = D * (d2cdr2 + (2 / r) * dcdr);
        const divChem = -mobility * (dcdr * muGradI + c * dmuGradDr);
        
        newConc[i] = c + dt * (divDiff + divChem);
      }
      
      const dcdr_center = (iterConcentration[2] - iterConcentration[0]) / (2 * dr);
      const d2cdr2_center = (iterConcentration[2] - 2 * iterConcentration[1] + iterConcentration[0]) / (dr * dr);
      newConc[0] = iterConcentration[0] + D * dt * (3 * d2cdr2_center);
      newConc[0] = Math.max(0, Math.min(this.maxConcentration, newConc[0]));
      
      const surfaceGrad = flux / D;
      newConc[n - 1] = iterConcentration[n - 2] + surfaceGrad * dr;
      newConc[n - 1] = Math.max(0, Math.min(this.maxConcentration, newConc[n - 1]));
      
      const totalLiBefore = this.getTotalLithiumInternal(iterConcentration);
      const totalLiAfter = this.getTotalLithiumInternal(newConc);
      const expectedChange = flux * dt * 4 * Math.PI * R * R;
      const actualChange = totalLiAfter - totalLiBefore;
      const correction = (expectedChange - actualChange) / (4/3 * Math.PI * R * R * R);
      
      for (let i = 0; i < n; i++) {
        newConc[i] = Math.max(0, Math.min(this.maxConcentration, newConc[i] + correction * 0.5));
      }
      
      let maxDiff = 0;
      for (let i = 0; i < n; i++) {
        maxDiff = Math.max(maxDiff, Math.abs(newConc[i] - prevIter[i]));
      }
      
      iterConcentration = newConc;
      
      if (maxDiff < tolerance * this.maxConcentration) {
        converged = true;
      }
    }
    
    this.concentration = iterConcentration;
  }

  getTotalLithiumInternal(concArray) {
    let total = 0;
    for (let i = 0; i < this.gridPoints; i++) {
      const r = this.radialPositions[i];
      const volume = 4 * Math.PI * r * r * this.dr;
      total += concArray[i] * volume;
    }
    return total;
  }

  solveCoupledSystem() {
    this.solveCoupledDiffusionStress(3, 1e-8);
    this.calculateStress();
  }

  checkCrackFormation() {
    const thresholdStress = this.fractureToughness;
    const n = this.gridPoints;
    
    for (let i = 0; i < n; i++) {
      const effectiveStress = Math.sqrt(
        this.stressRadial[i] * this.stressRadial[i] +
        this.stressHoop[i] * this.stressHoop[i] -
        this.stressRadial[i] * this.stressHoop[i]
      );
      
      if (effectiveStress > thresholdStress) {
        const existingCrack = this.cracks.find(c => 
          Math.abs(c.position - i) < 5
        );
        
        if (!existingCrack) {
          const angle = Math.random() * Math.PI * 2;
          this.cracks.push({
            position: i,
            radius: this.radialPositions[i],
            angle: angle,
            length: 0,
            maxLength: (this.particleRadius - this.radialPositions[i]) * (0.3 + Math.random() * 0.7),
            severity: (effectiveStress - thresholdStress) / thresholdStress,
            active: true
          });
        } else {
          existingCrack.severity = Math.max(
            existingCrack.severity,
            (effectiveStress - thresholdStress) / thresholdStress
          );
        }
      }
    }
    
    this.cracks.forEach(crack => {
      if (crack.active && crack.length < crack.maxLength) {
        crack.length += this.dr * 0.5 * crack.severity;
        crack.length = Math.min(crack.length, crack.maxLength);
      }
    });
    
    this.cracks = this.cracks.filter(c => c.severity > 0.01);
    
    if (this.cracks.length > 0 && this.timeStep % 10 === 0) {
      this.crackHistory.push({
        time: this.simulationTime,
        count: this.cracks.length,
        avgSeverity: this.cracks.reduce((sum, c) => sum + c.severity, 0) / this.cracks.length
      });
    }
  }

  step() {
    this.solveCoupledSystem();
    this.checkCrackFormation();
    this.timeStep++;
    this.simulationTime += this.dt;
  }

  getAverageConcentration() {
    let sum = 0;
    let volumeSum = 0;
    
    for (let i = 0; i < this.gridPoints; i++) {
      const r = this.radialPositions[i];
      const volume = 4 * Math.PI * r * r * this.dr;
      sum += this.concentration[i] * volume;
      volumeSum += volume;
    }
    
    return sum / volumeSum;
  }

  getSurfaceConcentration() {
    return this.concentration[this.gridPoints - 1];
  }

  getCenterConcentration() {
    return this.concentration[0];
  }

  getMaxStress() {
    let max = 0;
    for (let i = 0; i < this.gridPoints; i++) {
      const mag = Math.max(
        Math.abs(this.stressRadial[i]),
        Math.abs(this.stressHoop[i])
      );
      if (mag > max) max = mag;
    }
    return max;
  }

  getSOC() {
    const avg = this.getAverageConcentration();
    return (avg / this.maxConcentration) * 100;
  }

  getState() {
    return {
      timeStep: this.timeStep,
      simulationTime: this.simulationTime,
      concentration: Array.from(this.concentration),
      stressRadial: Array.from(this.stressRadial),
      stressHoop: Array.from(this.stressHoop),
      hydrostaticPressure: Array.from(this.calculateHydrostaticPressure()),
      cracks: JSON.parse(JSON.stringify(this.cracks)),
      averageConcentration: this.getAverageConcentration(),
      surfaceConcentration: this.getSurfaceConcentration(),
      maxStress: this.getMaxStress(),
      soc: this.getSOC(),
      radialPositions: Array.from(this.radialPositions),
      particleRadius: this.particleRadius,
      temperature: this.temperature,
      couplingStrength: this.couplingStrength
    };
  }

  reset() {
    this.timeStep = 0;
    this.simulationTime = 0;
    this.isRunning = false;
    this.crackHistory = [];
    this.lastSavedState = null;
    this.initializeGrid();
  }

  calculateStateChange() {
    const state = this.getState();
    
    if (!this.lastSavedState) {
      return {
        concChange: Infinity,
        stressChange: Infinity,
        shouldSave: true
      };
    }
    
    let maxConcDiff = 0;
    for (let i = 0; i < this.gridPoints; i++) {
      const diff = Math.abs(state.concentration[i] - this.lastSavedState.concentration[i]);
      maxConcDiff = Math.max(maxConcDiff, diff);
    }
    
    let maxStressDiff = 0;
    for (let i = 0; i < this.gridPoints; i++) {
      const diff = Math.abs(state.stressRadial[i] - this.lastSavedState.stressRadial[i]);
      maxStressDiff = Math.max(maxStressDiff, diff);
    }
    
    const concChange = maxConcDiff / this.maxConcentration;
    const stressChange = maxStressDiff / this.fractureToughness;
    
    return {
      concChange,
      stressChange,
      shouldSave: concChange > 0.01 || stressChange > 0.05
    };
  }

  saveCurrentState() {
    this.lastSavedState = this.getState();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BatterySimulation;
}
