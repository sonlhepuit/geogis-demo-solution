// The sample tower that opens first. Floor 6 is the demo floor: one company rents all of it.
// The two names were given by the site owner. Layout, rent and contract are made up, hence "mô phỏng".
export const DEMO = {
  name: 'TECHNOSOFT BUILDING (mô phỏng)',
  floor: 6,
  // plan type per floor: small units below, half floors above, one tenant on the demo floor
  planOf: (n) => (n === 6 ? 'C' : n <= 11 ? 'A' : 'B'),
  // fields that replace the random ones, by unit id
  fixed: (now) => ({
    '06.01': { status: 'leased', ready: null, sign: 'BHSOFT', tenant: 'BHSOFT (mô phỏng)', lease: { start: now - 23, months: 60, rent: 430000, esc: 3, free: 0, deposit: 3 } },
  }),
  // furniture shown when the unit is opened (furnish-core encodeLayout)
  layouts: [
    {
      id: 'DEMO06',
      unit: '06.01',
      name: 'Văn phòng BHSOFT (mô phỏng)',
      code: '1m00vy-n7.m002cq-n7.p00w8-17c.h002bm-15e.f001mc-1fe.f001mc-fa.b008h-1l3.o0031v-1op.o0031v-1ek.h00nm-15e.r102px-xc.s202pi-17c.c00190-1ef.c001zo-1ef.c00190-g9.c001zo-g9.d03b4-91-4g.d04tq-91-4g.d041ek-91-4g.d041ze-91-4g.d042k8-91-4g.d0230m-91-4g.d03b4-lj-4g.d01n2-lj-4g.d022oo-lj-4g.d0230m-lj-4g.d03b4-y1-4g.d0230m-y1-4g.d04tq-1n1-4g.d041ek-1n1-4g.d041ze-1n1-4g.d042k8-1n1-4g',
    },
  ],
};

// Company name to print on the plan. Other tenants stay behind the "hide tenant names" setting.
export const signOf = (u) => (u.sign && u.status === 'leased' && (u.tenant || '').startsWith(u.sign) ? u.sign : '');
