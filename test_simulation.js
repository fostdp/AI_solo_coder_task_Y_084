const fs = require('fs');
const path = require('path');

const BatterySimulation = require('./public/simulation.js');

class BatteryTestSuite {
  constructor() {
    this.results = {
      test1_ratePolarization: [],
      test2_stressThreshold: null,
      test3_cycleAging: [],
      test4_storageEfficiency: null
    };
    this.report = [];
  }

  log(message) {
    console.log(message);
    this.report.push(message);
  }

  async runAllTests() {
    this.log('='.repeat(80));
    this.log('🔋 电池电极锂离子扩散模拟 - 综合测试套件');
    this.log('='.repeat(80));
    this.log(`测试时间: ${new Date().toLocaleString()}`);
    this.log('');

    await this.test1_ratePolarization();
    this.log('');
    await this.test2_stressThreshold();
    this.log('');
    await this.test3_cycleAging();
    this.log('');
    await this.test4_storageEfficiency();
    this.log('');
    
    this.generateReport();
    return this.results;
  }

  async test1_ratePolarization() {
    this.log('📊 测试1：倍率与浓度极化关系验证');
    this.log('-'.repeat(80));

    const chargeRates = [0.1, 0.5, 1.0, 2.0, 3.0, 5.0];
    const testSteps = 200;

    for (const rate of chargeRates) {
      this.log(`  测试 ${rate.toFixed(1)}C 倍率...`);
      
      const sim = new BatterySimulation({
        chargeRate: rate,
        gridPoints: 100,
        particleRadius: 5e-6
      });

      for (let i = 0; i < testSteps; i++) {
        sim.step();
      }

      const state = sim.getState();
      const surfaceConc = state.surfaceConcentration;
      const centerConc = state.concentration[0];
      const polarization = surfaceConc - centerConc;
      const polarizationPercent = (polarization / state.averageConcentration) * 100;

      const result = {
        chargeRate: rate,
        surfaceConcentration: surfaceConc,
        centerConcentration: centerConc,
        averageConcentration: state.averageConcentration,
        polarization: polarization,
        polarizationPercent: polarizationPercent,
        maxStress: state.maxStress,
        simulationTime: state.simulationTime
      };

      this.results.test1_ratePolarization.push(result);
      
      this.log(`    ✓ 表面浓度: ${(surfaceConc / 1e4).toFixed(3)} ×10⁴ mol/m³`);
      this.log(`    ✓ 中心浓度: ${(centerConc / 1e4).toFixed(3)} ×10⁴ mol/m³`);
      this.log(`    ✓ 浓度极化: ${polarizationPercent.toFixed(2)}%`);
      this.log(`    ✓ 最大应力: ${(state.maxStress / 1e6).toFixed(2)} MPa`);
    }

    this.log('');
    this.log('  📈 极化趋势分析:');
    const firstPolarization = this.results.test1_ratePolarization[0].polarizationPercent;
    const lastPolarization = this.results.test1_ratePolarization[this.results.test1_ratePolarization.length - 1].polarizationPercent;
    const polarizationRatio = lastPolarization / firstPolarization;
    const rateRatio = chargeRates[chargeRates.length - 1] / chargeRates[0];
    
    this.log(`    倍率从 ${chargeRates[0]}C 增加到 ${chargeRates[chargeRates.length - 1]}C (×${rateRatio.toFixed(1)})`);
    this.log(`    极化从 ${firstPolarization.toFixed(2)}% 增加到 ${lastPolarization.toFixed(2)}% (×${polarizationRatio.toFixed(1)})`);
    
    const isLinear = Math.abs(polarizationRatio / rateRatio - 1) < 0.3;
    this.log(`    极化-倍率关系: ${isLinear ? '✅ 近似线性' : '⚠️  非线性'}`);

    return this.results.test1_ratePolarization;
  }

  async test2_stressThreshold() {
    this.log('⚡ 测试2：应力与颗粒破裂阈值测试');
    this.log('-'.repeat(80));

    const sim = new BatterySimulation({
      chargeRate: 5.0,
      gridPoints: 150,
      particleRadius: 10e-6,
      fractureToughness: 3.0e6
    });

    let firstCrackStep = null;
    let crackThresholdStress = null;
    let stepsWithCracks = 0;
    const maxSteps = 500;

    this.log('  运行模拟直到裂纹出现...');

    for (let i = 0; i < maxSteps; i++) {
      sim.step();
      const state = sim.getState();

      if (state.cracks.length > 0 && firstCrackStep === null) {
        firstCrackStep = i;
        crackThresholdStress = state.maxStress;
        this.log(`    ✓ 首条裂纹出现于时间步 ${i}`);
        this.log(`    ✓ 阈值应力: ${(crackThresholdStress / 1e6).toFixed(3)} MPa`);
        this.log(`    ✓ 表面浓度: ${(state.surfaceConcentration / 1e4).toFixed(3)} ×10⁴ mol/m³`);
      }

      if (state.cracks.length > 0) {
        stepsWithCracks++;
      }
    }

    const finalState = sim.getState();
    const crackSeverities = finalState.cracks.map(c => c.severity);
    const avgSeverity = crackSeverities.length > 0 
      ? crackSeverities.reduce((a, b) => a + b, 0) / crackSeverities.length 
      : 0;

    this.results.test2_stressThreshold = {
      firstCrackStep: firstCrackStep,
      crackThresholdStress: crackThresholdStress,
      fractureToughness: sim.fractureToughness,
      totalCracks: finalState.cracks.length,
      averageSeverity: avgSeverity,
      maxSeverity: crackSeverities.length > 0 ? Math.max(...crackSeverities) : 0,
      stressToToughnessRatio: crackThresholdStress ? crackThresholdStress / sim.fractureToughness : null
    };

    this.log('');
    this.log('  📊 裂纹统计:');
    this.log(`    总裂纹数: ${finalState.cracks.length}`);
    this.log(`    平均严重程度: ${avgSeverity.toFixed(3)}`);
    this.log(`    最大严重程度: ${this.results.test2_stressThreshold.maxSeverity.toFixed(3)}`);
    
    if (crackThresholdStress) {
      const ratio = this.results.test2_stressThreshold.stressToToughnessRatio;
      this.log(`    应力/断裂韧性比: ${ratio.toFixed(3)}`);
      this.log(`    阈值准确性: ${ratio >= 0.9 && ratio <= 1.1 ? '✅ 准确' : '⚠️  有偏差'}`);
    } else {
      this.log('    ⚠️  未检测到裂纹（可能需要更高倍率或更长时间）');
    }

    return this.results.test2_stressThreshold;
  }

  async test3_cycleAging() {
    this.log('🔄 测试3：循环老化容量衰减模拟');
    this.log('-'.repeat(80));

    const numCycles = 20;
    const stepsPerHalfCycle = 150;
    const sim = new BatterySimulation({
      chargeRate: 1.0,
      gridPoints: 100,
      particleRadius: 5e-6
    });

    this.log(`  模拟 ${numCycles} 次充放电循环...`);

    let initialCapacity = null;

    for (let cycle = 0; cycle < numCycles; cycle++) {
      sim.setChargeRate(1.0);
      for (let i = 0; i < stepsPerHalfCycle; i++) {
        sim.step();
      }

      sim.setChargeRate(-1.0);
      for (let i = 0; i < stepsPerHalfCycle; i++) {
        sim.step();
      }

      const state = sim.getState();
      const dischargeCapacity = state.averageConcentration;
      
      if (initialCapacity === null) {
        initialCapacity = dischargeCapacity;
      }

      const capacityRetention = (dischargeCapacity / initialCapacity) * 100;
      const capacityFade = 100 - capacityRetention;

      const cycleResult = {
        cycle: cycle + 1,
        averageConcentration: state.averageConcentration,
        capacityRetention: capacityRetention,
        capacityFade: capacityFade,
        maxStress: state.maxStress,
        crackCount: state.cracks.length,
        simulationTime: state.simulationTime
      };

      this.results.test3_cycleAging.push(cycleResult);

      if ((cycle + 1) % 5 === 0) {
        this.log(`    循环 ${cycle + 1}/${numCycles}: 容量保持 ${capacityRetention.toFixed(2)}%, 裂纹 ${state.cracks.length} 条`);
      }
    }

    const firstCycle = this.results.test3_cycleAging[0];
    const lastCycle = this.results.test3_cycleAging[this.results.test3_cycleAging.length - 1];
    
    this.log('');
    this.log('  📉 老化分析:');
    this.log(`    初始容量: ${(firstCycle.averageConcentration / 1e4).toFixed(3)} ×10⁴ mol/m³`);
    this.log(`    最终容量: ${(lastCycle.averageConcentration / 1e4).toFixed(3)} ×10⁴ mol/m³`);
    this.log(`    容量衰减: ${lastCycle.capacityFade.toFixed(2)}%`);
    this.log(`    每循环平均衰减: ${(lastCycle.capacityFade / numCycles).toFixed(3)}%`);
    
    const fadeRate = lastCycle.capacityFade / numCycles;
    const cyclesTo80Percent = fadeRate > 0 ? Math.floor(20 / fadeRate) : Infinity;
    this.log(`    预计80%容量寿命: ${cyclesTo80Percent === Infinity ? '>1000' : cyclesTo80Percent} 循环`);

    return this.results.test3_cycleAging;
  }

  async test4_storageEfficiency() {
    this.log('💾 测试4：变化感知存储效率测试');
    this.log('-'.repeat(80));

    const sim = new BatterySimulation({
      chargeRate: 1.0,
      gridPoints: 100,
      particleRadius: 5e-6
    });

    const totalSteps = 500;
    let snapshotsSaved = 0;
    let snapshotsSkipped = 0;
    const savedChanges = [];

    this.log(`  运行 ${totalSteps} 步模拟，比较固定频率 vs 变化感知存储...`);

    for (let i = 0; i < totalSteps; i++) {
      sim.step();

      const changeCheck = sim.calculateStateChange();
      const forceSave = i % 100 === 0;
      const minInterval = 50;

      if ((changeCheck.shouldSave || forceSave) && 
          (i - (savedChanges.length > 0 ? savedChanges[savedChanges.length - 1].step : 0)) >= minInterval) {
        snapshotsSaved++;
        savedChanges.push({
          step: i,
          concChange: changeCheck.concChange,
          stressChange: changeCheck.stressChange
        });
        sim.saveCurrentState();
      } else {
        snapshotsSkipped++;
      }
    }

    const fixedFrequencySaves = Math.floor(totalSteps / 100);
    const reductionPercent = ((fixedFrequencySaves - snapshotsSaved) / fixedFrequencySaves) * 100;

    this.results.test4_storageEfficiency = {
      totalSteps: totalSteps,
      snapshotsSaved: snapshotsSaved,
      snapshotsSkipped: snapshotsSkipped,
      fixedFrequencySaves: fixedFrequencySaves,
      storageReductionPercent: Math.max(0, reductionPercent),
      savedChanges: savedChanges,
      avgChangeConc: savedChanges.reduce((sum, s) => sum + s.concChange, 0) / savedChanges.length,
      avgChangeStress: savedChanges.reduce((sum, s) => sum + s.stressChange, 0) / savedChanges.length
    };

    this.log(`    变化感知保存: ${snapshotsSaved} 次`);
    this.log(`    固定频率保存: ${fixedFrequencySaves} 次`);
    this.log(`    跳过保存: ${snapshotsSkipped} 次`);
    this.log(`    存储减少: ${this.results.test4_storageEfficiency.storageReductionPercent.toFixed(1)}%`);
    this.log(`    平均浓度变化触发: ${(this.results.test4_storageEfficiency.avgChangeConc * 100).toFixed(2)}%`);
    this.log(`    平均应力变化触发: ${(this.results.test4_storageEfficiency.avgChangeStress * 100).toFixed(2)}%`);

    this.log('');
    this.log('  📊 效率评估:');
    if (reductionPercent > 50) {
      this.log('    ✅ 优秀：存储减少超过50%');
    } else if (reductionPercent > 20) {
      this.log('    ✅ 良好：存储减少20-50%');
    } else {
      this.log('    ⚠️  一般：存储减少不足20%');
    }

    return this.results.test4_storageEfficiency;
  }

  generateReport() {
    this.log('='.repeat(80));
    this.log('📋 测试总结报告');
    this.log('='.repeat(80));

    this.log('');
    this.log('1️⃣  倍率-极化关系:');
    if (this.results.test1_ratePolarization.length > 0) {
      const rates = this.results.test1_ratePolarization.map(r => `${r.chargeRate}C`).join(', ');
      this.log(`   测试倍率: ${rates}`);
      const maxPolar = Math.max(...this.results.test1_ratePolarization.map(r => r.polarizationPercent));
      this.log(`   最大极化: ${maxPolar.toFixed(2)}%`);
    }

    this.log('');
    this.log('2️⃣  应力-破裂阈值:');
    if (this.results.test2_stressThreshold) {
      const t = this.results.test2_stressThreshold;
      if (t.firstCrackStep !== null) {
        this.log(`   裂纹出现步数: ${t.firstCrackStep}`);
        this.log(`   阈值应力: ${(t.crackThresholdStress / 1e6).toFixed(3)} MPa`);
        this.log(`   总裂纹数: ${t.totalCracks}`);
      } else {
        this.log('   ⚠️  未检测到裂纹');
      }
    }

    this.log('');
    this.log('3️⃣  循环老化:');
    if (this.results.test3_cycleAging.length > 0) {
      const last = this.results.test3_cycleAging[this.results.test3_cycleAging.length - 1];
      this.log(`   测试循环: ${this.results.test3_cycleAging.length} 次`);
      this.log(`   容量保持: ${last.capacityRetention.toFixed(2)}%`);
      this.log(`   容量衰减: ${last.capacityFade.toFixed(2)}%`);
    }

    this.log('');
    this.log('4️⃣  存储效率:');
    if (this.results.test4_storageEfficiency) {
      const s = this.results.test4_storageEfficiency;
      this.log(`   存储减少: ${s.storageReductionPercent.toFixed(1)}%`);
      this.log(`   实际保存: ${s.snapshotsSaved} 次 (固定频率: ${s.fixedFrequencySaves} 次)`);
    }

    this.log('');
    this.log('='.repeat(80));
    this.log('✅ 所有测试完成！');
    this.log('='.repeat(80));

    const reportFile = path.join(__dirname, 'test_report.txt');
    fs.writeFileSync(reportFile, this.report.join('\n'));
    this.log(`报告已保存到: ${reportFile}`);

    const jsonFile = path.join(__dirname, 'test_results.json');
    fs.writeFileSync(jsonFile, JSON.stringify(this.results, null, 2));
    this.log(`详细数据已保存到: ${jsonFile}`);
  }
}

async function main() {
  console.log('加载BatterySimulation类...');
  if (typeof BatterySimulation === 'undefined') {
    console.error('错误: 无法加载BatterySimulation类');
    process.exit(1);
  }
  console.log('BatterySimulation类加载成功！');
  console.log('');

  const suite = new BatteryTestSuite();
  await suite.runAllTests();
}

main().catch(err => {
  console.error('测试执行失败:', err);
  process.exit(1);
});
