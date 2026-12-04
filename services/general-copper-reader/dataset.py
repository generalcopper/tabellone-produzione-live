"""Validate isolated Danea exports and build a read-only, multi-source snapshot.

No Danea connection or business writes. Sources are immutable exports associated
with the company by the guarded exporter and a SHA-256 manifest.
"""
import argparse
import collections
import datetime as dt
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import re
import zipfile
import xml.etree.ElementTree as ET
from reader import COMPANY, ReadError, atomic_json, parse_documents, utc

NS = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
CENT = Decimal('.01')


def read_xlsx(path):
    with zipfile.ZipFile(path) as z:
        if sum(i.file_size for i in z.infolist()) > 300 * 1024 * 1024:
            raise ValueError('Workbook too large')
        strings = []
        if 'xl/sharedStrings.xml' in z.namelist():
            for e in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('s:si', NS):
                strings.append(''.join(x.text or '' for x in e.findall('.//s:t', NS)))
        names = [n for n in z.namelist() if re.fullmatch(r'xl/worksheets/sheet\d+\.xml', n)]
        if len(names) != 1:
            raise ValueError('Expected exactly one worksheet')
        rows = []
        for _, row in ET.iterparse(z.open(names[0]), events=('end',)):
            if row.tag != '{' + NS['s'] + '}row':
                continue
            out = []
            for cell in row.findall('s:c', NS):
                col = 0
                for ch in re.match(r'[A-Z]+', cell.attrib['r'])[0]:
                    col = col * 26 + ord(ch) - 64
                t = cell.attrib.get('t'); v = cell.find('s:v', NS)
                value = v.text if v is not None else None
                if t == 's':
                    value = strings[int(value)] if value is not None else ''
                elif t == 'inlineStr':
                    value = ''.join(x.text or '' for x in cell.findall('.//s:t', NS))
                if value is not None and value != '':
                    if col > 200:
                        raise ValueError('Too many nonempty columns')
                    while len(out) < col: out.append(None)
                    out[col - 1] = value
            if out: rows.append(out)
            row.clear()
            if len(rows) > 250002: raise ValueError('Too many worksheet rows')
        return rows


def dec(value):
    if value in (None, ''): return None
    try:
        v = Decimal(str(value))
        if not v.is_finite() or abs(v) > Decimal('1e14'): raise ValueError('Number outside limits')
        return v
    except InvalidOperation:
        raise ValueError('Invalid numeric value') from None


def num(value, money=False):
    v = dec(value)
    return None if v is None else str(v.quantize(CENT) if money else v)


def excel_date(value):
    if value in (None, ''): return None
    n = dec(value)
    if n != int(n) or not 1 <= n <= 100000: raise ValueError('Invalid Excel date')
    return (dt.date(1899, 12, 30) + dt.timedelta(days=int(n))).isoformat()


def table(path, count, count_column=None):
    rows = read_xlsx(path)
    header = rows[0]
    if len(set(header)) != len(header) or any(not h for h in header):
        raise ValueError('Missing or duplicate headers')
    footer = None
    if count_column is not None:
        footer = dict(zip(header, rows.pop()))
        if int(footer[count_column]) != count: raise ValueError('Footer count mismatch')
    records = [dict(zip(header, row)) for row in rows[1:]]
    if len(records) != count: raise ValueError('Source row count mismatch')
    return records, footer


def reconcile(records, footer, fields):
    for field in fields:
        actual = sum((dec(r.get(field)) or Decimal(0) for r in records), Decimal(0)).quantize(CENT)
        expected = dec(footer.get(field))
        if expected is None or actual != expected.quantize(CENT):
            raise ValueError('Footer reconciliation failed: ' + field)


def state_label(value):
    return (value or '').split(':')[0].strip()


def enrich_documents(documents, records, kind=None):
    types = {'Fattura': 'I', "Fattura d'acconto": 'J', 'Nota di credito': 'N'}
    index = {}
    for r in records:
        k = (kind or types[r['Tipo doc.']], excel_date(r['Data']), r['N.'])
        if k in index: raise ValueError('Ambiguous document list identity')
        index[k] = r
    for d in documents:
        k = (d['type'], d['date'], d['number'] + d['numbering'])
        if k not in index: raise ValueError('XML/list document mismatch')
        r = index.pop(k)
        total = r.get('Tot. documento', r.get('Tot. dovuto'))
        if dec(total) is None or abs(dec(total) - dec(d['total'])) > CENT:
            raise ValueError('XML/list total mismatch')
        if r.get('Tot. netto Iva') is not None and abs(dec(r['Tot. netto Iva']) - dec(d['net_total'])) > CENT:
            raise ValueError('XML/list net total mismatch')
        d.update(status=r.get('Stato') or '', status_label=state_label(r.get('Stato')),
                 comment=r.get('Commento') or d.get('comment') or '',
                 expected_date=excel_date(r.get('Concl. prevista')) or d.get('expected_date'),
                 agent=r.get('Agente') or d.get('agent') or '',
                 payment_method=r.get('Pagamento') or '',
                 remaining=num(r.get('Ancora da saldare'), True),
                 amount_due=num(r.get('Tot. dovuto'), True),
                 advance_label=r.get('Acconto') or '')
    if index: raise ValueError('Unmatched list documents')


def products(records):
    seen = set(); result = []
    for i, r in enumerate(records):
        code = r.get('Cod.') or ''
        if code and code in seen: raise ValueError('Duplicate product code')
        if code: seen.add(code)
        managed = r.get('Tipologia') not in ('Articolo', 'Servizio')
        stock = {key: num(r.get(label)) for key, label in {
            'on_hand': 'Q.tà giacenza', 'committed': 'Q.tà impegnata',
            'available': 'Q.tà disponibile', 'incoming': 'Q.tà in arrivo',
            'minimum': 'Scorta min.'}.items()}
        if managed and all(stock[k] is not None for k in ('on_hand', 'committed', 'available')):
            if abs(dec(stock['on_hand']) - dec(stock['committed']) - dec(stock['available'])) > Decimal('.00001'):
                raise ValueError('Inventory reconciliation failed')
        result.append(dict(id=hashlib.sha256(('sku:' + code if code else 'source-row:' + str(i+2)).encode()).hexdigest(),
                           source_row=i+2, code=code, description=r.get('Descrizione') or '',
                           kind=r.get('Tipologia') or '', category=r.get('Categoria') or '',
                           subcategory=r.get('Sottocategoria') or '', unit=r.get('Cod. Udm') or '',
                           vat_code=r.get('Cod. Iva') or '', barcode=r.get('Cod. a barre') or '',
                           supplier=r.get('Fornitore') or '', supplier_code=r.get('Cod. fornitore') or '',
                           supplier_product_code=r.get('Cod. prod. forn.') or '',
                           supplier_price=num(r.get('Prezzo forn.')), managed=managed,
                           stock=stock if managed else {k: None for k in stock},
                           stock_status=r.get('Stato magazzino') or '', location=r.get('Ubicazione') or '',
                           prices=[num(r.get('Listino '+str(n))) for n in range(1,8)],
                           price_formulas=[r.get('Formula listino '+str(n)) or '' for n in range(1,8)],
                           last_purchase_price=num(r.get("Ultimo costo d'acq.")),
                           average_purchase_price=num(r.get("Costo medio d'acq.")),
                           notes=r.get('Note') or '', warehouse_scope='all'))
    return result


def purchases(records):
    result = []; ids = set()
    types = {'Reg. fattura fornitore':'invoice','Reg. nota di credito fornitore':'credit'}
    for r in records:
        identity = [r.get(k) for k in ('Tipo doc.', 'Data reg.', 'Prot.', 'Cod. fornitore', 'Data doc.', 'N. doc.')]
        key = hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()
        if key in ids: raise ValueError('Duplicate purchase registration')
        ids.add(key)
        result.append(dict(id=key, kind=types[r['Tipo doc.']], date=excel_date(r.get('Data reg.')),
                           document_date=excel_date(r.get('Data doc.')), number=r.get('N. doc.') or '',
                           protocol=r.get('Prot.') or '', supplier_code=r.get('Cod. fornitore') or '',
                           supplier=r.get('Fornitore') or '', comment=r.get('Commento') or '',
                           net_total=num(r.get('Tot. netto Iva'),True), vat_total=num(r.get('Iva'),True),
                           total=num(r.get('Tot. registrazione'),True), amount_due=num(r.get('Tot. dovuto'),True),
                           remaining=num(r.get('Ancora da saldare'),True), adjustment=num(r.get('Abbuono'),True),
                           last_payment_date=excel_date(r.get('Data ultimo pagam.')),
                           payment_method=r.get('Pagamento') or ''))
    return result


def ledger(records):
    result = []; seen = collections.Counter()
    for r in records:
        if r.get('Saldato') not in ('Sì','No'): raise ValueError('Unknown settlement status')
        paid = r['Saldato'] == 'Sì'
        settled = excel_date(r.get('Data saldo')); due = excel_date(r.get('Data scadenza'))
        if paid and not settled: raise ValueError('Settled movement without settlement date')
        income, expense = dec(r.get('Entrate')), dec(r.get('Uscite'))
        if income is not None and expense is not None: raise ValueError('Ambiguous movement direction')
        if income is None and expense is None: raise ValueError('Movement without amount')
        if (income if income is not None else expense) < 0: raise ValueError('Unexpected movement sign')
        digest = hashlib.sha256(json.dumps(r,sort_keys=True,ensure_ascii=False).encode()).hexdigest()
        seen[digest] += 1  # Identical movements can be legitimate. Never deduplicate them.
        result.append(dict(id=digest+':'+str(seen[digest]), date=excel_date(r['Data']), due_date=due,
                           settled_date=settled, paid=paid, direction='in' if income is not None else 'out',
                           amount=num(income if income is not None else expense,True),
                           resource=r.get('Risorsa') or '', subject_code=r.get('Cod. Soggetto') or '',
                           subject=r.get('Soggetto') or '', description=r.get('Descrizione') or '',
                           reference=r.get('Rif. pagamento') or '', payment_method=r.get('Modalità pagamento') or '',
                           document_date=excel_date(r.get('Doc: Data registr.')),
                           document_protocol=r.get('Doc: Protocollo') or '',
                           document_amount=num(r.get('Doc: Importo dovuto'),True)))
    return result


def build(root, manifest):
    if manifest.get('company') != COMPANY or manifest.get('guard') != 'RW000898/GENERALCOPPER/Amministrazione/GIEMMEGI SERVER':
        raise ValueError('Exporter identity not verified')
    sources = manifest['sources']; data = {}; coverage = []
    for key, source in sources.items():
        filename = source['file']
        if Path(filename).name != filename: raise ValueError('Invalid source filename')
        p = root / filename; raw = p.read_bytes()
        if len(raw) > 128*1024*1024 or hashlib.sha256(raw).hexdigest() != source['sha256'].lower():
            raise ValueError('Source hash mismatch: ' + key)
        dt.datetime.fromisoformat(source['exported_at'].replace('Z','+00:00'))
        if filename.endswith('.DefXml'):
            parsed = parse_documents(raw, {'company': COMPANY})
            if len(parsed['documents']) != source['count']: raise ValueError('XML source count mismatch')
            data[key] = parsed['documents']
        else:
            data[key] = table(p, source['count'], source.get('footer_count_column'))
        coverage.append({k: source[k] for k in ('file','sha256','exported_at','count','scope')} | {'id': key})
    docs = []
    for xml_key, list_key, kind in [('sales','sales_list',None),('orders','orders_list','C'),('ddt','ddt_list','D'),('supplier_orders','supplier_orders_list','E')]:
        rows, footer = data[list_key]
        enrich_documents(data[xml_key], rows, kind)
        docs += data[xml_key]
    reconcile(*data['sales_list'], ['Tot. documento','Tot. netto Iva','Ancora da saldare'])
    reconcile(*data['orders_list'], ['Tot. dovuto'])
    reconcile(*data['ddt_list'], ['Tot. documento'])
    reconcile(*data['supplier_orders_list'], ['Tot. documento'])
    reconcile(*data['purchases'], ['Tot. netto Iva','Iva','Tot. registrazione','Tot. dovuto','Ancora da saldare'])
    reconcile(*data['ledger'], ['Entrate','Uscite'])
    snapshot = dict(schema_version=2,company=COMPANY,imported_at=utc(),documents=docs,
                    products=products(data['products'][0]), purchases=purchases(data['purchases'][0]),
                    ledger=ledger(data['ledger'][0]), sources=coverage,
                    coverage=dict(source='verified_danea_exports',inventory=True,complete_accounting=False,
                                  sales_period=manifest['sales_period'],ddt_period=manifest['ddt_period'],
                                  warehouse_scope='all',warehouse_count=6,
                                  price_tax_basis='not_verified',price_list_names=['Listino '+str(n) for n in range(1,8)],
                                  production=False),
                    acquisition=dict(mode='validated_snapshot',scheduled=False))
    snapshot['summary'] = dict(documents=len(docs),rows=sum(len(d['rows']) for d in docs),
                               products=len(snapshot['products']),purchases=len(snapshot['purchases']),
                               ledger=len(snapshot['ledger']),sources=len(sources))
    return snapshot


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--exports',type=Path,required=True)
    parser.add_argument('--manifest',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args = parser.parse_args()
    snapshot = build(args.exports, json.loads(args.manifest.read_text()))
    args.output.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    atomic_json(args.output,snapshot)
    print(json.dumps({'validated':True,'summary':snapshot['summary'],'bytes':args.output.stat().st_size}))
