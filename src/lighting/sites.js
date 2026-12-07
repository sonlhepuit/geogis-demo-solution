// Sites the demo can manage. Each one is built from the OpenStreetMap roads inside its bbox,
// to show the same platform serving a city district, an industrial park or a campus.
export const SITES = {
  hoankiem: {
    id: 'hoankiem',
    name: 'Đô thị · Hoàn Kiếm, Hà Nội',
    short: 'Hoàn Kiếm',
    kind: 'Đô thị',
    prefix: 'HK',
    bbox: [105.8445, 21.0215, 105.8605, 21.0375],
    zones: ['Phố cổ (Tây Bắc)', 'Ven sông (Đông Bắc)', 'Cửa Nam (Tây Nam)', 'Tràng Tiền (Đông Nam)'],
    teams: ['Đội 1 · Phố cổ', 'Đội 2 · Ven sông', 'Đội ứng cứu 24/7'],
    eventZone: 0,
  },
  industrial: {
    id: 'industrial',
    name: 'Khu công nghiệp (mẫu) · Đông Anh, Hà Nội',
    short: 'KCN mẫu',
    kind: 'Khu công nghiệp',
    prefix: 'KCN',
    bbox: [105.758, 21.098, 105.79, 21.122],
    zones: ['Lô A (Tây Bắc)', 'Lô B (Đông Bắc)', 'Lô C (Tây Nam)', 'Lô D (Đông Nam)'],
    teams: ['Đội vận hành KCN', 'Nhà thầu điện', 'Đội ứng cứu 24/7'],
    eventZone: 1,
  },
};
