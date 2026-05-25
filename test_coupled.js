const fs = require('fs');
const path = require('path');
const BatterySimulation = require('./public/simulation.js');

class CoupledSolverTest {
  constructor() {
    this.results = {};
    this.report = [];
  }

  log(message) {
    console.log(message);
    this.report.push(message);
  }

  async runAllTests() {
    this.log('='.repeat(80));
    this.log('🔗 扩散-应力耦合求解器测试');
    this.log('='.repeat(80));
    this.log(`测试时间: ${new Date().toLocaleString()}`);
    this.log('');

    await this.test1_initialConsistency();
    this.log('');
    await this.test2_couplingEffect();
    this.log('');
    await this.test3_convergence();
    this.log('');
    await this.test4_stability();
    this.log('');
    await this.test5_energyConservation();
    this.log('');
    
    this.generateReport();
    return this.results;
  }

  async test1_initialConsistency() {
    this.log('📐 测试1：初始状态自洽性验证');
    this.log('-'.repeat(80));

    const sim = new BatterySimulation({
      chargeRate: 0.0,
      gridPoints: 100,
      particleRadius: 5e-6,
      couplingStrength: 1.0
    });

    const state = sim.getState();
    const initialConc = state.concentration[0];
    
    let concConsistent = true;
    for (let i = 0; i < state.concentration.length; i++) {
      if (Math.abs(state.concentration[i] - initialConc) > 1e-10) {
        concConsistent = false;
        break;
      }
    }

    let stressZero = true;
    for (let i = 0; i < state.stressRadial.length; i++) {
      if (Math.abs(state.stressRadial[i]) > 1e-10 || Math.abs(state.stressHoop[i]) > 1e-10) {
        stressZero = false;
        break;
      }
    }

    this.results.test1 = {
      concentrationUniform: concConsistent,
      initialStressZero: stressZero,
      initialConcValue: initialConc
    };

    this.log(`  浓度均匀性: ${concConsistent ? '✅ 一致' : '❌ 不一致'}`);
    this.log(`  初始应力为零: ${stressZero ? '✅ 正确' : '❌ 非零'}`);
    this.log(`  初始浓度: ${(initialConc / 1e4).toFixed(3)} ×10⁴ mol/m³`);
  }

  async test2_couplingEffect() {
    this.log('⚡ 测试2：压-化学耦合效应验证');
    this.log('-'.repeat(80));

    const testSteps = 200;
    const chargeRate = 2.0;

    this.log('  运行耦合求解 vs 非耦合求解对比...');

    const simCoupled = new BatterySimulation({
      chargeRate: chargeRate,
      gridPoints: 100,
      particleRadius: 5e-6,
      couplingStrength: 1.0
    });

    const simUncoupled = new BatterySimulation({
      chargeRate: chargeRate,
      gridPoints: 100,
      particleRadius: 5e-6,
      couplingStrength: 0.0
    });

    for (let i = 0; i < testSteps; i++) {
      simCoupled.step();
      simUncoupled.step();
    }

    const stateCoupled = simCoupled.getState();
    const stateUncoupled = simUncoupled.getState();

    let maxConcDiff = 0;
    let maxStressDiff = 0;
    for (let i = 0; i < stateCoupled.concentration.length; i++) {
      maxConcDiff = Math.max(maxConcDiff, 
        Math.abs(stateCoupled.concentration[i] - stateUncoupled.concentration[i]));
      maxStressDiff = Math.max(maxStressDiff,
        Math.abs(stateCoupled.stressRadial[i] - stateUncoupled.stressRadial[i]));
    }

    const avgConcCoupled = stateCoupled.averageConcentration;
    const avgConcUncoupled = stateUncoupled.averageConcentration;

    const surfaceConcCoupled = stateCoupled.surfaceConcentration;
    const surfaceConcUncoupled = stateUncoupled.surfaceConcentration;

    this.results.test2 = {
      maxConcentrationDifference: maxConcDiff,
      maxStressDifference: maxStressDiff,
      avgConcCoupled: avgConcCoupled,
      avgConcUncoupled: avgConcUncoupled,
      surfaceConcCoupled: surfaceConcCoupled,
      surfaceConcUncoupled: surfaceConcUncoupled,
      couplingEffectExists: maxConcDiff > 1e-10 || maxStressDiff > 1e-10
    };

    this.log(`  浓度最大差异: ${(maxConcDiff / 1e4).toFixed(6)} ×10⁴ mol/m³`);
    this.log(`  应力最大差异: ${(maxStressDiff / 1e6).toFixed(6)} MPa`);
    this.log(`  耦合表面浓度: ${(surfaceConcCoupled / 1e4).toFixed(4)} ×10⁴ mol/m³`);
    this.log(`  非耦合表面浓度: ${(surfaceConcUncoupled / 1e4).toFixed(4)} ×10⁴ mol/m³`);
    this.log(`  耦合效应存在: ${this.results.test2.couplingEffectExists ? '✅ 存在' : '⚠️  不明显'}`);
    
    if (this.results.test2.couplingEffectExists) {
      const surfaceDiffPercent = Math.abs(surfaceConcCoupled - surfaceConcUncoupled) / surfaceConcUncoupled * 100;
      this.log(`  表面浓度相对差异: ${surfaceDiffPercent.toFixed(4)}%`);
    }
  }

  async test3_convergence() {
    this.log('🔄 测试3：耦合迭代收敛性');
    this.log('-'.repeat(80));

    const sim = new BatterySimulation({
      chargeRate: 3.0,
      gridPoints: 100,
      particleRadius: 5e-6,
      couplingStrength: 1.0
    });

    const testIterations = [1, 2, 3, 5, 10];
    const convergenceResults = [];

    for (const maxIter of testIterations) {
      const simTest = new BatterySimulation({
        chargeRate: 3.0,
        gridPoints: 100,
        particleRadius: 5e-6,
        couplingStrength: 1.0
      });

      simTest.solveCoupledDiffusionStress = function(iterations = maxIter) {
        BatterySimulation.prototype.solveCoupledDiffusionStress.call(this, iterations, 1e-10);
      };

      const prevConc = new Float32Array(simTest.concentration);
      simTest.step();
      
      let maxChange = 0;
      for (let i = 0; i < simTest.concentration.length; i++) {
        maxChange = Math.max(maxChange, Math.abs(simTest.concentration[i] - prevConc[i]));
      }

      convergenceResults.push({
        iterations: maxIter,
        maxChange: maxChange,
        maxStress: simTest.getMaxStress()
      });
    }

    this.results.test3 = {
      convergenceData: convergenceResults,
      stableAfter3Iter: convergenceResults[2].maxChange < convergenceResults[0].maxChange * 0.5
    };

    for (const result of convergenceResults) {
      this.log(`  ${result.iterations}次迭代: 浓度变化 = ${(result.maxChange / 1e4).toFixed(6)} ×10⁴ mol/m³, 最大应力 = ${(result.maxStress / 1e6).toFixed(3)} MPa`);
    }

    this.log(`  3次迭代后收敛: ${this.results.test3.stableAfter3Iter ? '✅ 良好' : '⚠️  需要更多迭代'}`);
  }

  async test4_stability() {
    this.log('🛡️  测试4：长时间运行稳定性');
    this.log('-'.repeat(80));

    const sim = new BatterySimulation({
      chargeRate: 1.0,
      gridPoints: 100,
      particleRadius: 5e-6,
      couplingStrength: 1.0
    });

    const totalSteps = 500;
    let maxConc = 0;
    let minConc = Infinity;
    let maxStress = 0;
    let oscillating = false;
    let prevAvgConc = sim.getAverageConcentration();

    this.log(`  运行 ${totalSteps} 步模拟...`);

    for (let i = 0; i < totalSteps; i++) {
      sim.step();
      
      const avgConc = sim.getAverageConcentration();
      maxConc = Math.max(maxConc, ...sim.concentration);
      minConc = Math.min(minConc, ...sim.concentration);
      maxStress = Math.max(maxStress, sim.getMaxStress());
      
      if (i > 0 && Math.abs(avgConc - prevAvgConc) > 1e-6 && i > 100) {
        const diff = Math.abs(avgConc - prevAvgConc) / prevAvgConc;
        if (diff > 0.01) {
          oscillating = true;
        }
      }
      prevAvgConc = avgConc;
    }

    const concPhysical = minConc >= -1e-6 && maxConc <= sim.maxConcentration * 1.1;
    const stressBounded = maxStress < 1e9;

    this.results.test4 = {
      totalSteps: totalSteps,
      minConcentration: minConc,
      maxConcentration: maxConc,
      maxStress: maxStress,
      concentrationPhysical: concPhysical,
      stressBounded: stressBounded,
      oscillating: oscillating,
      stable: concPhysical && stressBounded && !oscillating
    };

    this.log(`  浓度范围: [${(minConc / 1e4).toFixed(4)}, ${(maxConc / 1e4).toFixed(4)}] ×10⁴ mol/m³`);
    this.log(`  最大应力: ${(maxStress / 1e6).toFixed(3)} MPa`);
    this.log(`  浓度在物理范围内: ${concPhysical ? '✅ 是' : '❌ 否'}`);
    this.log(`  应力有界: ${stressBounded ? '✅ 是' : '❌ 否'}`);
    this.log(`  无振荡: ${!oscillating ? '✅ 稳定' : '⚠️  可能振荡'}`);
    this.log(`  整体稳定性: ${this.results.test4.stable ? '✅ 稳定' : '❌ 不稳定'}`);
  }

  async test5_energyConservation() {
    this.log('⚡ 测试5：电荷守恒验证');
    this.log('-'.repeat(80));

    const sim = new BatterySimulation({
      chargeRate: 2.0,
      gridPoints: 100,
      particleRadius: 5e-6,
      couplingStrength: 1.0
    });

    const initialTotalLi = this.getTotalLithium(sim);
    const testSteps = 200;

    this.log(`  初始总锂量: ${(initialTotalLi).toExponential(4)} mol`);
    this.log(`  运行 ${testSteps} 步充电...`);

    for (let i = 0; i < testSteps; i++) {
      sim.step();
    }

    const finalTotalLi = this.getTotalLithium(sim);
    const flux = sim.getSurfaceFlux();
    const expectedIncrease = flux * testSteps * sim.dt * 4 * Math.PI * sim.particleRadius * sim.particleRadius;
    
    const actualIncrease = finalTotalLi - initialTotalLi;
    const errorPercent = Math.abs(actualIncrease - expectedIncrease) / Math.abs(expectedIncrease) * 100;

    this.results.test5 = {
      initialTotalLi: initialTotalLi,
      finalTotalLi: finalTotalLi,
      expectedIncrease: expectedIncrease,
      actualIncrease: actualIncrease,
      errorPercent: errorPercent,
      conserved: errorPercent < 5.0
    };

    this.log(`  最终总锂量: ${(finalTotalLi).toExponential(4)} mol`);
    this.log(`  理论增加量: ${(expectedIncrease).toExponential(4)} mol`);
    this.log(`  实际增加量: ${(actualIncrease).toExponential(4)} mol`);
    this.log(`  守恒误差: ${errorPercent.toFixed(2)}%`);
    this.log(`  电荷守恒: ${this.results.test5.conserved ? '✅ 良好 (<5%)' : '⚠️  需要改进'}`);
  }

  getTotalLithium(sim) {
    let total = 0;
    for (let i = 0; i < sim.gridPoints; i++) {
      const r = sim.radialPositions[i];
      const volume = 4 * Math.PI * r * r * sim.dr;
      total += sim.concentration[i] * volume;
    }
    return total;
  }

  generateReport() {
    this.log('');
    this.log('='.repeat(80));
    this.log('📋 耦合求解器测试总结');
    this.log('='.repeat(80));

    let passed = 0;
    let total = 0;

    this.log('');
    this.log('1️⃣  初始自洽性:');
    if (this.results.test1) {
      const t = this.results.test1;
      total++;
      if (t.concentrationUniform && t.initialStressZero) {
        this.log('   ✅ 通过');
        passed++;
      } else {
        this.log('   ❌ 失败');
      }
    }

    this.log('');
    this.log('2️⃣  耦合效应:');
    if (this.results.test2) {
      total++;
      if (this.results.test2.couplingEffectExists) {
        this.log('   ✅ 通过 - 耦合效应明显');
        passed++;
      } else {
        this.log('   ⚠️  部分通过 - 耦合效应不明显');
      }
    }

    this.log('');
    this.log('3️⃣  迭代收敛:');
    if (this.results.test3) {
      total++;
      if (this.results.test3.stableAfter3Iter) {
        this.log('   ✅ 通过 - 3次迭代后收敛');
        passed++;
      } else {
        this.log('   ⚠️  部分通过');
      }
    }

    this.log('');
    this.log('4️⃣  数值稳定性:');
    if (this.results.test4) {
      total++;
      if (this.results.test4.stable) {
        this.log('   ✅ 通过 - 长时间稳定');
        passed++;
      } else {
        this.log('   ❌ 失败');
      }
    }

    this.log('');
    this.log('5️⃣  电荷守恒:');
    if (this.results.test5) {
      total++;
      if (this.results.test5.conserved) {
        this.log('   ✅ 通过 - 误差 < 5%');
        passed++;
      } else {
        this.log('   ⚠️  部分通过');
      }
    }

    this.log('');
    this.log('='.repeat(80));
    this.log(`📊 总体结果: ${passed}/${total} 项测试通过`);
    this.log('='.repeat(80));

    const reportFile = path.join(__dirname, 'coupled_test_report.txt');
    fs.writeFileSync(reportFile, this.report.join('\n'));
    this.log(`报告已保存到: ${reportFile}`);

    const jsonFile = path.join(__dirname, 'coupled_test_results.json');
    fs.writeFileSync(jsonFile, JSON.stringify(this.results, null, 2));
    this.log(`详细数据已保存到: ${jsonFile}`);
  }
}

async function main() {
  console.log('加载耦合求解器测试...');
  const test = new CoupledSolverTest();
  await test.runAllTests();
}

main().catch(err => {
  console.error('测试执行失败:', err);
  process.exit(1);
});
