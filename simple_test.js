const http = require('http');

function post(path, data) {
  return new Promise((resolve, reject) => {
    const json = JSON.stringify(data);
    const req = http.request({
      hostname: 'localhost',
      port: 3001,
      path: path,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(json)
      }
    }, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { resolve({ raw: body }); }
      });
    });
    req.on('error', reject);
    req.write(json);
    req.end();
  });
}

function get(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://localhost:3001${path}`, (res) => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { resolve({ raw: body }); }
      });
    }).on('error', reject);
  });
}

async function test() {
  console.log('开始测试...\n');
  
  try {
    // 1. 保存参数
    const param = await post('/api/parameters', {
      charge_rate: 2.0,
      particle_radius: 5.0,
      diffusion_coefficient: 1.0e-12,
      max_concentration: 3.5e4,
      partial_molar_volume: 3.0e-6,
      youngs_modulus: 10e9,
      poissons_ratio: 0.3
    });
    console.log('1. 保存参数:', param);
    const paramId = param.id;
    
    // 2. 测试变化检测
    const check1 = await post('/api/snapshots/check', {
      parameter_id: paramId,
      time_step: 0,
      average_concentration: 10500,
      max_stress: 100000,
      max_concentration: 35000
    });
    console.log('2. 初始检测:', check1);
    
    // 3. 保存快照
    const snap = await post('/api/snapshots', {
      parameter_id: paramId,
      time_step: 0,
      concentration_data: Array(100).fill(10500),
      stress_data: { radial: Array(100).fill(0), hoop: Array(100).fill(0) },
      crack_data: [],
      average_concentration: 10500,
      max_stress: 100000,
      max_concentration: 35000
    });
    console.log('3. 保存快照:', snap);
    
    // 4. 检测无变化
    const check2 = await post('/api/snapshots/check', {
      parameter_id: paramId,
      time_step: 50,
      average_concentration: 10500,
      max_stress: 100000,
      max_concentration: 35000
    });
    console.log('4. 无变化检测:', check2);
    
    // 5. 检测浓度变化
    const check3 = await post('/api/snapshots/check', {
      parameter_id: paramId,
      time_step: 100,
      average_concentration: 11000,
      max_stress: 100000,
      max_concentration: 35000
    });
    console.log('5. 浓度变化检测:', check3);
    
    // 6. 检测应力变化
    const check4 = await post('/api/snapshots/check', {
      parameter_id: paramId,
      time_step: 150,
      average_concentration: 10500,
      max_stress: 2000000,
      max_concentration: 35000
    });
    console.log('6. 应力变化检测:', check4);
    
    // 7. 元数据
    const meta = await get(`/api/snapshots/metadata/${paramId}`);
    console.log('7. 元数据:', meta);
    
    // 8. 统计
    const stats = await get('/api/stats');
    console.log('8. 统计:', JSON.stringify(stats, null, 2));
    
    console.log('\n✅ 所有测试完成!');
    
  } catch (e) {
    console.error('❌ 测试失败:', e.message);
  }
}

test();
