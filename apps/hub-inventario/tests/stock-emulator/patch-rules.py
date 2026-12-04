from pathlib import Path
import re

source = Path(__file__).with_name('rules-before.rules').read_text()
helpers = '''
    // General Copper: common revision for atomic stock changes.
    function hubStockEnabled(orgId) {
      return orgId == 'generalcopper'
        && exists(/databases/$(database)/documents/orgs/generalcopper/hubStockProtocol/main)
        && get(/databases/$(database)/documents/orgs/generalcopper/hubStockProtocol/main).data.enabled == true;
    }
    function hubDdtOwned(orgId) {
      return hubStockEnabled(orgId)
        && get(/databases/$(database)/documents/orgs/generalcopper/hubStockProtocol/main).data.get('workerOwnsDdt', false) == true;
    }
    function hubMovementEditable(orgId, data) {
      return !hubDdtOwned(orgId) || data.get('source', '') != 'DaneaXML';
    }
    function hubStockRevisionAdvanced() {
      let before = get(/databases/$(database)/documents/orgs/generalcopper/hubStockProtocol/main).data;
      let after = getAfter(/databases/$(database)/documents/orgs/generalcopper/hubStockProtocol/main).data;
      return before.enabled == true && before.ready == true && before.version == 1
        && after.revision == before.revision + 1;
    }
    function hubStockWriteAllowed(orgId) {
      return !hubStockEnabled(orgId) || hubStockRevisionAdvanced();
    }

    match /orgs/generalcopper/hubDdtAutomation/main {
      allow read: if isMember();
      allow write: if false;
    }
    match /orgs/generalcopper/hubDdtState/{id} {
      allow read: if isMember();
      allow write: if false;
    }
    match /orgs/generalcopper/hubDdtOperations/{id} {
      allow read: if isAdmin();
      allow write: if false;
    }
    match /orgs/generalcopper/hubStockProtocol/main {
      allow read: if isMember();
      allow create, delete: if false;
      allow update: if isMember() && hubStockRevisionAdvanced()
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['revision', 'updatedAt'])
        && request.resource.data.updatedAt == request.time;
    }
    match /orgs/generalcopper/hubStockBalances/{balanceId} {
      allow read: if isMember();
      allow delete: if false;
      allow create: if isMember() && hubStockRevisionAdvanced()
        && request.resource.data.quantityMilli is int && request.resource.data.quantityMilli >= 0
        && request.resource.data.updatedAt == request.time;
      allow update: if isMember() && hubStockRevisionAdvanced()
        && request.resource.data.key == resource.data.key
        && request.resource.data.quantityMilli is int
        && (request.resource.data.quantityMilli >= 0 || request.resource.data.quantityMilli >= resource.data.quantityMilli)
        && request.resource.data.updatedAt == request.time;
    }
'''
anchor = '    // --- HUB INVENTARIO (stessa logica Member/Admin di powderUsers) ---'
assert source.count(anchor) == 1
source = source.replace(anchor, helpers + '\n' + anchor)
for name in ['inventoryMovements', 'finishedInventoryMovements']:
    pattern = r'(match /orgs/\{orgId\}/' + name + r'/\{[^}]+\} \{)(.*?)(\n\s*\})'
    matches = list(re.finditer(pattern, source, re.S))
    assert len(matches) == 1, name
    match = matches[0]
    body = match.group(2).replace('allow create: if isMember();', 'allow create: if isMember() && hubStockWriteAllowed(orgId) && hubMovementEditable(orgId, request.resource.data);').replace('allow update, delete: if isAdmin();', 'allow update: if isAdmin() && hubStockWriteAllowed(orgId) && hubMovementEditable(orgId, resource.data) && hubMovementEditable(orgId, request.resource.data);\n  allow delete: if isAdmin() && hubStockWriteAllowed(orgId) && hubMovementEditable(orgId, resource.data);')
    assert body != match.group(2)
    source = source[:match.start(2)] + body + source[match.end(2):]
for name,role in [('daneaDdts','isAdmin'),('daneaDdtCompleted','isMember')]:
    pattern = r'(match /orgs/\{orgId\}/' + name + r'/\{[^}]+\} \{)(.*?)(\n\s*\})'
    matches=list(re.finditer(pattern,source,re.S)); assert len(matches)==1,name
    match=matches[0]
    body=match.group(2).replace('allow create, update, delete: if '+role+'();','allow create, update, delete: if '+role+'() && !hubDdtOwned(orgId);')
    assert body!=match.group(2)
    source=source[:match.start(2)]+body+source[match.end(2):]
Path(__file__).with_name('rules-candidate.rules').write_text(source)
