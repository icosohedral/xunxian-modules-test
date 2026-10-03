import type { Preset } from './types';

export const presets: Preset[] = [
  {
    id: 'ride', label: '乘骑蛤蟆', seal: '骑', config: 'gw_cwniuwa_905.cct',
    parts: ['m_mz_001', 'm_st_001', 'm_wqa_001', 'm_xz_001'], scale: 0.64,
    note: '基础骑乘外形 · 四件部件',
  },
  {
    id: 'young', label: '幼年牛蛙', seal: '幼', config: 'gw_cwniuwa_905.cct',
    parts: ['m_mz_004', 'm_st_004', 'm_wqa_001', 'm_xz_004'], scale: 0.30,
    note: '幼体外形 · 参考缩放 0.30',
  },
  {
    id: 'adult', label: '成年牛蛙', seal: '成', config: 'gw_cwniuwa_905.cct',
    parts: ['m_mz_005', 'm_st_005', 'm_wqa_001', 'm_xz_005'], scale: 0.50,
    note: '成体外形 · 参考缩放 0.50',
  },
  {
    id: 'king', label: '牛蛙王', seal: '王', config: 'gw_cwniuwa_905.cct',
    parts: ['m_mz_007', 'm_sc_007', 'm_st_007', 'm_wqa_001', 'm_xz_007'], scale: 1.10,
    note: '王体外形 · 含背部装饰',
  },
  {
    id: 'gold', label: '金蛤蟆', seal: '金', config: 'gw_cwniuwaa_905.cct',
    parts: ['m_mz_001', 'm_mz_001a', 'm_st_001', 'm_wqa_001', 'm_xz_001'], scale: 0.60,
    note: '金甲犀蟾 · 外部粒子缺失',
  },
];
