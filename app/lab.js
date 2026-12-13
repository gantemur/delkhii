import { reliefField } from './relief-spectrum.js';
import { catalogue, pure, spectrum, synthetic, format, transfer } from './harmonics.js';
import { ramp } from './elevation.js';

const copy = {
  real:['Газрын гадаргын спектр','Relief spectrum'],
  bars:['0–64 · Баганын өндөр нь чадлын язгууртай пропорционал', '0–64 · Bar height shows the square root of power'],
  verifying:['Өгөгдлийг шалгаж байна…','Verifying the relief data…'],
  loadFailed:['Өгөгдлийг шалгаж чадсангүй','Relief data verification failed'],
  cells:['EGM2008 · 0.25° нүдний дундаж, далайн ёроолыг оруулсан. Туйлд захын мөрийн дундаж утгыг авна.',
    'EGM2008 · 0.25° cell means include the ocean floor. Poles use the end row mean.'],
  smooth:['Зэргийг хязгаарлахад гадарга толигор болж, зарим утгын тэмдэг ч солигдоно. RMS нь цэг бүрийн алдааг хязгаарлахгүй. Өнгийг интерполяцилснаар тэгийн ойролцоо тэмдэг зөрж болно. Тоон утгыг цэг дээр шууд бодно.',
    'Truncation smooths relief and can reverse its sign. Global RMS gives no local bound. Colours interpolate the reconstruction, so even the sign can differ near zero. Values use the direct series.'],
  example:['Жишээ сонгох · (282, 97), L = 64 үед +2755 → −3319 м',
    'Pick cell (282, 97) · +2755 → −3319 m at L = 64'],
  pure:['Цэвэр гармоник','Pure harmonic'], spectrum:['Хиймэл спектр','Synthetic spectrum'],
  lab:['Гармоникууд','Harmonics'], degree:['Зэрэг ℓ','Degree ℓ'], family:['Бүлэг','Family'],
  member:['Гишүүн','Member'], separated:['Хувьсагч ялгасан','Separated'], zonal:['Тэнхлэгийн','Zonal'],
  'free-layers':['Чөлөөт давхарга','Free layers'], cube:['Кубын тэгш хэм','Cube-adapted'],
  icosahedral:['Икосаэдр','Icosahedral'], 'orthonormal-basis':['Ортонормаль суурь','Orthonormal basis'],
  examples:['Тэнхлэгийн жишээнүүд','Zonal examples'],
  'independent-basis':['Ерөнхийдөө ортогональ биш суурь','Generally nonorthogonal basis'],
  'tight-frame':['Илүүдэл хүрээ · 6 гишүүн, 5 хэмжээс','Redundant frame · 6 members in 5 dimensions'],
  'distinguished-member':['Ганц онцгой гишүүн','Single invariant member'],
  dim:['Хэмжээс','Dimension'], even:['тэгш','even'], odd:['сондгой','odd'],
  pattern:['Хээг эргүүлэх · тэнхлэг (°)','Rotate pattern · axis (°)'],
  yaw:['Азимут Z','Yaw Z'], tilt:['Налалт Y','Tilt Y'], roll:['Эргэлт Z','Roll Z'],
  scale:['Өнгөний хуваарь','Colour scale'], fixed:['Тогтмол ±1','Fixed ±1'],
  peak:['Оргил утга','Peak'], estimate:['тооцоолсон оргил','estimated peak'],
  case:['Жишээ','Example'], mixed:['Холимог','Mixed'], constant:['Тогтмол −2 м','Constant −2 m'],
  layer:['Зураг','Display'], source:['Эх орон','Original'], fit:['Ойролцоолол','Reconstruction'],
  difference:['Үлдэгдэл','Residual'], cutoff:['Дээд зэрэг','Cutoff'],
  mean:['Дундаж','Global mean'], rms:['Үлдэгдлийн RMS','Residual RMS'],
  explained:['Тайлбарласан дисперс','Variance explained'], undefined:['тодорхойгүй','undefined'],
  power:['Зэргийн чадал','Degree power'], clip:['Өнгө хязгаарлагдсан','Colour clipped'],
  unknown:['Мэдэгдэхгүй цэг','Masked samples'], off:['Үлдэгдлийн өнгө идэвхгүй','Residual colours off'],
  preview:['Урьдчилсан дүрслэл','Approximate preview'], checked:['Шалгасан дүрслэл','Checked display'],
  uncertain:['Нарийвчлал тодорхойгүй','Precision unknown'],
  failed:['Дүрслэлийн алдаа','Display failed'], retry:['Дахин оролдох','Retry'],
  value:['Шууд утга','Direct value'], unit:['нэгжгүй','dimensionless'],
  norm:['L² норм = 1','L² norm = 1'], axis:['Эргэсэн тэнхлэг','Rotated axis'],
};
const $ = id => document.getElementById(id);
const val = id => $(id).value;
const write = (id, value) => { $(id).textContent = value; };
const fixed = n => Number(n.toFixed(5));
const options = (id, pairs, selected) => {
  $(id).replaceChildren(...pairs.map(([value,text]) => new Option(text,value)));
  $(id).value = String(selected);
};

export function createLab(change, retry) {
  let en = false, field, fixture, last, failed, pending;
  const t = key => copy[key][+en];
  const active = () => ['pure','spectrum','real'].includes(val('base'));
  function populate(reset = false) {
    const degree = Number(val('degree'));
    const names = ['separated','zonal','free-layers'];
    if (degree === 2) names.push('icosahedral');
    if (degree >= 3) names.push('cube');
    const family = names.includes(val('family')) ? val('family') : 'separated';
    options('family', names.map(k => [k,t(k)]), family);
    const { members } = catalogue(degree,family);
    const index = reset || !val('member') ? (family === 'separated' ? degree : 0) : val('member');
    options('member', members.map((v,i) => [i,v.replaceAll('tau','τ')]),index);
  }
  function translate(language) {
    en = language === 'en';
    for (const el of document.querySelectorAll('[data-lab]')) el.textContent = t(el.dataset.lab);
    populate();
    if (field) { describe(); quality(last,failed); }
    else if (active()) unavailable();
  }
  function describe() {
    const f = field;
    const isPure = f.layer === 'pure';
    write('lab-title',t('lab') + ' · ' + t(val('base')));
    $('pure-options').hidden = !isPure;
    $('synthetic-options').hidden = isPure;
    if (isPure) {
      const extra = f.kind === 'tight-frame' ? ' · τ=(1+√5)/2 · 5/6 Bᵀ' : '';
      write('classification', t(f.kind) + extra + ' · ℓ=' + f.degree + ' · −Δ: ' + f.eigenvalue +
        ' · ' + t('dim') + ' ' + f.dimension + ' · ' + t(f.degree%2 ? 'odd':'even'));
      write('axis', 'Rz Ry Rz · ' + t('axis') + ' (' + f.axis.map(fixed).join(', ') + ')');
    } else {
      write('limit', f.L);
      write('power-now',f.spec.real ? 'E' + f.L + ' / 4π = ' + f.powers[f.L].toFixed(3) + ' m²' : '');
      $('powers').toggleAttribute('data-spectrum',!!f.spec.real);
      write('global',format(f.mean,' m',en));
      write('rms',f.spec.real ? f.rms.toFixed(3)+' m' : format(f.rms,' m',en));
      write('explained',f.explained === null ? t('undefined') : format(f.explained*100,'%',en));
      $('powers').replaceChildren(...f.powers.map((v,i) => {
        const el = document.createElement('span');
        if (f.spec.real) {
          el.style.height = 42*Math.sqrt(v/f.powers[0])+'px';
          el.setAttribute('aria-label', 'ℓ='+i+' · '+v.toFixed(3)+' m²');
        } else el.textContent = i + ' · ' + v.toFixed(2);
        el.toggleAttribute('data-kept',i <= f.L);
        el.title = (f.spec.real ? 'ℓ='+i+' · ' : '') + String(v) + ' m²';
        return el;
      }));
    }
    write('magnitude', f.label.replaceAll('tau','τ') + ' · ' + (isPure ? t('norm') + ' · ' + t('unit') : 'm')
      + (f.estimated ? ' · ' + t('estimate') : ''));
    const metres = !isPure && !f.residual;
    $('lab-ramp').style.background = metres ? ramp : '';
    $('lab-ticks').toggleAttribute('data-metres',metres);
    $('lab-ticks').replaceChildren(...[f.range[0],0,f.range[1]].map(n => {
      const el = document.createElement('span');
      el.textContent = String(fixed(n));
      return el;
    }));
  }
  function quality(info, error = false) {
    last = info;
    failed = error;
    if (!field) return;
    const ready = info?.harmonic.qualified && !error;
    const off = field.residual && !ready;
    $('lab-key').hidden = off || error;
    $('lab-retry').hidden = !error;
    $('quality').toggleAttribute('data-preview',!ready);
    write('quality', t(error ? 'failed' : ready ? 'checked' : 'preview') +
      (off ? ' · ' + t('off') : '') + (info?.unknown ? ' · ' + t('unknown') + ' ' + info.unknown : ''));
    write('clipping', info?.counts.clipped ? t('clip') + ' · ' + info.counts.clipped + ' px' : '');
  }
  function unavailable() {
    field = null;
    $('lab-key').hidden = true;
    $('lab-retry').hidden = pending === 'verifying';
    $('quality').toggleAttribute('data-preview', true);
    write('quality',t(pending ?? 'uncertain'));
    for (const id of ['classification','axis','clipping','power-now','powers','original','fit','difference','global','rms','explained']) {
      write(id,'');
      $(id).removeAttribute('title');
    }
    write('value-label',t('value'));
    $('field-value').removeAttribute('title');
    write('field-value',format(null,'',en));
  }
  function refresh(input, error = false) {
    pending = null;
    const mode = val('base');
    $('harmonics').hidden = !active();
    field = null;
    if (!active()) return;
    write('lab-title',t('lab') + ' · ' + t(mode));
    $('pure-options').hidden = mode !== 'pure';
    const real = mode === 'real';
    $('prefix-control').hidden = !real;
    $('fixture-control').hidden = $('synthetic-cutoff').hidden = real;
    $('relief-note').hidden = $('bar-note').hidden = !real || !input;
    $('synthetic-options').hidden = mode === 'pure' || (real && !input);
    if (real && !input) {
      pending = error ? 'loadFailed' : 'verifying';
      return unavailable();
    }
    if (!real && fixture?.source !== val('fixture')) fixture = synthetic(val('fixture'));
    if (mode === 'pure') {
      const [yaw,tilt,roll] = ['yaw','tilt','roll'].map(id => Number(val(id)));
      field = pure({ degree:Number(val('degree')), family:val('family'), index:Number(val('member')),
        yaw,tilt,roll,scale:val('amplitude') });
    } else if (real) field = reliefField(input,Number(val('prefix')),val('quantity'));
    else field = spectrum(fixture,Number(val('cutoff')),val('quantity'));
    describe();
    quality(null);
  }
  function read(d) {
    if (!field) return unavailable();
    const values = field.spec.real ? field.point(d) : null;
    const value = values ? values[['source','fit','difference'].indexOf(field.layer)] : field.direct(d);
    const pure = field.layer === 'pure';
    if (!pure) {
      (values ?? field.point(d)).forEach((v,i) => {
        const id = ['original','fit','difference'][i];
        write(id,values && Number.isFinite(v) ? v.toFixed(3)+' m' : format(v,' m',en));
        $(id).title = Number.isFinite(v) ? v + ' m' : '';
      });
    }
    write('value-label',t('value') + (transfer(field,value).clip ? ' · ' + t('clip') : ''));
    write('field-value',format(value,pure ? '' : ' m',en));
    $('field-value').title = Number.isFinite(value) ? String(value) + (pure ? '' : ' m') : '';
  }
  $('harmonics').addEventListener('change', e => {
    if (e.target.id === 'cutoff') return;
    if (e.target.type === 'number' && (!e.target.validity.valid || !e.target.value)) {
      e.target.value = field.spec[e.target.id];
      return;
    }
    if (['family','degree'].includes(e.target.id)) populate(true);
    change();
  });
  $('cutoff').addEventListener('input',change);
  $('lab-retry').addEventListener('click',retry);
  return { translate, active, refresh, read, quality, unavailable, get field() { return field; }, get fixture() { return fixture; } };
}
