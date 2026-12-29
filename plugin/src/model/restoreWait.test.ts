import { BackupObjects, backupObjects } from './backupContents';
import { bindingOf, gaveUpWaiting, heldBehind, ignoreBindingWords, listsEverything, nextWords, prepareTimeoutMs, restoreSplits, restoreWaits, splitDiskVms, startsByItself, unsureWords, waitingFor, waitingVolumes, WaitInput, waitNext, waitWords, wayOut } from './restoreWait';
import { backup, obj, T } from './testing';

const LVM = obj('StorageClass', 'topolvm-provisioner', { volumeBindingMode: 'WaitForFirstConsumer' });
const CEPH = obj('StorageClass', 'ceph-rbd', { volumeBindingMode: 'Immediate' });
const AT = T('2026-12-29T03:00:00Z');
const OLD = '2026-12-01T00:00:00Z';
const LATER = '2026-12-29T05:00:00Z';

const vm = (name: string, claims: string[], o: { ns?: string; strategy?: string; created?: string; running?: boolean } = {}) =>
  obj('VirtualMachine', name, {
    metadata: { name, namespace: o.ns ?? 'shop', creationTimestamp: o.created ?? OLD },
    spec: { runStrategy: o.strategy ?? 'Halted', template: { spec: { volumes: claims.map(c => ({ name: c, persistentVolumeClaim: { claimName: c } })) } } },
    status: o.running === undefined ? undefined : { created: o.running },
  });
const pod = (name: string, claims: string[], o: { ns?: string; created?: string; phase?: string } = {}) =>
  obj('Pod', name, {
    metadata: { name, namespace: o.ns ?? 'shop', creationTimestamp: o.created ?? OLD },
    spec: { volumes: claims.map(c => ({ name: c, persistentVolumeClaim: { claimName: c } })) },
    status: { phase: o.phase ?? 'Running' },
  });

const vol = (pvc: string, storageClass: string | undefined = 'topolvm-provisioner', namespace = 'shop') => ({ namespace, pvc, storageClass });
const VM = 'kubevirt.io/v1/VirtualMachine';
const VMI = 'kubevirt.io/v1/VirtualMachineInstance';

const input = (o: Partial<WaitInput> = {}): WaitInput => ({
  spec: { backupName: 'shop-1' },
  volumes: [vol('web-root')],
  list: { 'v1/Pod': [], [VM]: ['shop/web'] },
  listComplete: true,
  at: AT,
  contents: null,
  storageClasses: [LVM, CEPH],
  classMap: {},
  live: { vms: [], pods: [], claims: [] },
  ...o,
});
const contents = (o: Partial<BackupObjects> = {}): BackupObjects => ({ pods: [], claims: [], vms: [], workloads: [], ...o });
const names = (l: { pvc: string }[]) => l.map(x => x.pvc);

describe('before a restore: from the lists', () => {
  it('a VM with no running instance in the backup was stopped: its disk waits, named with the VM', () => {
    const r = restoreWaits(input({ live: { vms: [vm('web', ['web-root'])], pods: [], claims: [] } }));
    expect(r.waits).toEqual([{ namespace: 'shop', pvc: 'web-root', target: 'shop', storageClass: 'topolvm-provisioner', vm: 'web' }]);
    expect(r.unsure).toEqual([]);
  });

  it('a VM that ran starts again: no warning; one that someone has to start each time (Manual) waits', () => {
    const list = { 'v1/Pod': ['shop/virt-launcher-web-abcde'], [VM]: ['shop/web'], [VMI]: ['shop/web'] };
    const ran = (strategy: string) => restoreWaits(input({ list, live: { vms: [vm('web', ['web-root'], { strategy })], pods: [], claims: [] } }));
    expect(ran('Always')).toEqual({ waits: [], unsure: [], volumesUnknown: false });
    // Stopped since: what counts is that it ran at the backup.
    expect(ran('Halted').waits).toEqual([]);
    expect(names(ran('Manual').waits)).toEqual(['web-root']);
  });

  it('the VM is gone from the cluster: nothing used the volume, and it may be a disk of the stopped VM', () => {
    const r = restoreWaits(input());
    expect(r.waits).toEqual([{ namespace: 'shop', pvc: 'web-root', target: 'shop', storageClass: 'topolvm-provisioner', perhapsOf: ['web'] }]);
    // A VM made again since, under the same name, says nothing about the backup's.
    expect(restoreWaits(input({ live: { vms: [vm('web', ['other'], { created: LATER })], pods: [], claims: [] } })).waits[0].perhapsOf).toEqual(['web']);
  });

  it('pods of the backup that are gone: Cellar cannot tell; live ones older than the backup say what they use', () => {
    const list = { 'v1/Pod': ['shop/db-0', 'shop/api-1'] };
    const volumes = [vol('data-db-0'), vol('old')];
    const gone = restoreWaits(input({ volumes, list }));
    expect(gone.waits).toEqual([]);
    expect(gone.unsure.map(x => [x.pvc, x.why])).toEqual([['data-db-0', 'use'], ['old', 'use']]);
    const one = restoreWaits(input({ volumes, list, live: { vms: [], pods: [pod('db-0', ['data-db-0'])], claims: [] } }));
    expect(names(one.unsure)).toEqual(['old']);
    const all = restoreWaits(input({ volumes, list, live: { vms: [], pods: [pod('db-0', ['data-db-0']), pod('api-1', [])], claims: [] } }));
    expect(names(all.waits)).toEqual(['old']);
    expect(all.unsure).toEqual([]);
    // A pod with that name made after the backup is another one.
    expect(names(restoreWaits(input({ volumes, list, live: { vms: [], pods: [pod('db-0', ['data-db-0'], { created: LATER }), pod('api-1', [])], claims: [] } })).unsure)).toEqual(['data-db-0', 'old']);
  });

  it('a list with parts left out by the backup’s filters proves nothing', () => {
    const r = restoreWaits(input({ listComplete: false, live: { vms: [vm('web', ['web-root'])], pods: [], claims: [] } }));
    expect(r.waits).toEqual([]);
    expect(r.unsure[0].why).toBe('use');
    expect(restoreWaits(input({ list: null })).unsure[0].why).toBe('use');
  });

  it('which backups list everything', () => {
    const b = (spec: object, labels?: Record<string, string>) => backup('b', { at: '2026-12-29T03:00:00Z', spec, labels });
    const cm = (text: string) => obj('ConfigMap', 'p', { data: { 'policy.yaml': text } });
    expect(listsEverything(b({}), undefined)).toBe(true);
    expect(listsEverything(b({ labelSelector: { matchLabels: { app: 'x' } } }), undefined)).toBe(false);
    expect(listsEverything(b({ excludedResources: ['pods'] }), undefined)).toBe(false);
    const policy = { resourcePolicy: { kind: 'configmap', name: 'p' } };
    expect(listsEverything(b(policy), undefined)).toBe(false);
    expect(listsEverything(b(policy), cm('version: v1\nvolumePolicies: []'))).toBe(true);
    expect(listsEverything(b(policy), cm('version: v1\nnamespacedFilterPolicies: []'))).toBe(false);
    expect(listsEverything(b(policy, { 'cellar.magesgate.com/vm': 'web' }), undefined)).toBe(true);
  });
});

describe('before a restore: from the backup’s contents', () => {
  it('names the disks of stopped VMs and the volumes no pod uses', () => {
    const c = contents({
      vms: [vm('web', ['web-root', 'web-data']), vm('db', ['db-root'], { strategy: 'Always' })],
      pods: [pod('api-1', ['data']), pod('job-1', ['done'], { phase: 'Succeeded' })],
      claims: [obj('PersistentVolumeClaim', 'late', { metadata: { name: 'late', namespace: 'shop' }, spec: { storageClassName: 'topolvm-provisioner' } })],
    });
    const r = restoreWaits(input({ contents: c, list: null, volumes: [vol('web-root'), vol('web-data'), vol('db-root'), vol('data'), vol('done'), vol('late', undefined)] }));
    expect(r.waits.map(x => [x.pvc, x.vm])).toEqual([['web-root', 'web'], ['web-data', 'web'], ['done', undefined], ['late', undefined]]);
    expect(r.unsure).toEqual([]);
  });

  it('a workload that makes pods again uses its claims; scaled to zero it does not', () => {
    const sts = (replicas: number) => obj('StatefulSet', 'db', { metadata: { name: 'db', namespace: 'shop' }, spec: { replicas, volumeClaimTemplates: [{ metadata: { name: 'data' } }], template: { spec: {} } } });
    const run = (replicas: number) => names(restoreWaits(input({ contents: contents({ workloads: [sts(replicas)] }), volumes: [vol('data-db-0'), vol('data-db-1')] })).waits);
    expect(run(2)).toEqual([]);
    expect(run(1)).toEqual(['data-db-1']);
    expect(run(0)).toEqual(['data-db-0', 'data-db-1']);
  });

  it('the run strategy the restore gives every VM wins', () => {
    const c = contents({ vms: [vm('web', ['web-root'])] });
    expect(restoreWaits(input({ contents: c, labels: { 'velero.kubevirt.io/restore-run-strategy': 'Always' } })).waits).toEqual([]);
    expect(names(restoreWaits(input({ contents: contents({ vms: [vm('web', ['web-root'], { strategy: 'Always' })] }), labels: { 'velero.kubevirt.io/restore-run-strategy': 'Halted' } })).waits)).toEqual(['web-root']);
    expect([startsByItself(vm('a', [], { strategy: 'RerunOnFailure' })), startsByItself(obj('VirtualMachine', 'a', { spec: { running: false } })), startsByItself(obj('VirtualMachine', 'a', { spec: {} }))]).toEqual([true, false, null]);
  });
});

describe('before a restore: the storage class and the restore’s own choices', () => {
  const stopped = { live: { vms: [vm('web', ['web-root'])], pods: [], claims: [] } };

  it('only a class that binds at first use waits, as the mapping leaves it', () => {
    expect(restoreWaits(input({ ...stopped, volumes: [vol('web-root', 'ceph-rbd')] }))).toEqual({ waits: [], unsure: [], volumesUnknown: false });
    expect(restoreWaits(input({ ...stopped, classMap: { 'topolvm-provisioner': 'ceph-rbd' } })).waits).toEqual([]);
    expect(names(restoreWaits(input({ ...stopped, volumes: [vol('web-root', 'ceph-rbd')], classMap: { 'ceph-rbd': 'topolvm-provisioner' } })).waits)).toEqual(['web-root']);
    // No class of this cluster waits: nothing to say, whatever is not known.
    expect(restoreWaits(input({ volumes: null, storageClasses: [CEPH] }))).toEqual({ waits: [], unsure: [], volumesUnknown: false });
    // The class is not in this cluster: the wizard says that on its own.
    expect(restoreWaits(input({ ...stopped, volumes: [vol('web-root', 'gone')] })).unsure).toEqual([]);
  });

  it('a class or a mapping that cannot be read is said, neither a warning nor an all-clear', () => {
    for (const o of [{ storageClasses: null }, { classMap: null }, { volumes: [{ namespace: 'shop', pvc: 'web-root' }] }]) {
      const r = restoreWaits(input({ ...stopped, ...o }));
      expect(r.waits).toEqual([]);
      expect(r.unsure.map(x => x.why)).toEqual(['class']);
    }
    expect(restoreWaits(input({ volumes: null })).volumesUnknown).toBe(true);
    expect(bindingOf('x', [LVM])).toBe('missing');
  });

  it('what is not restored, or exists, does not wait; into another namespace it does', () => {
    expect(restoreWaits(input({ ...stopped, spec: { restorePVs: false } })).waits).toEqual([]);
    expect(restoreWaits(input({ ...stopped, spec: { includedNamespaces: ['wiki'] } })).waits).toEqual([]);
    const live = { vms: [vm('web', ['web-root'])], pods: [], claims: [obj('PersistentVolumeClaim', 'web-root', { metadata: { name: 'web-root', namespace: 'shop' } })] };
    expect(restoreWaits(input({ live })).waits).toEqual([]);
    expect(restoreWaits(input({ live, spec: { namespaceMapping: { shop: 'shop-2' } } })).waits.map(x => x.target)).toEqual(['shop-2']);
  });

  it('labels, resources or a modifier: Cellar cannot tell', () => {
    for (const spec of [{ labelSelector: { matchLabels: { app: 'x' } } }, { includedResources: ['persistentvolumeclaims'] }, { excludedResources: ['pods'] }, { resourceModifier: { kind: 'configmap', name: 'm' } }]) {
      const r = restoreWaits(input({ ...stopped, spec }));
      expect(r.waits).toEqual([]);
      expect(r.unsure.map(x => x.why)).toEqual(['choices']);
    }
    expect(restoreWaits(input({ ...stopped, defaultModifier: true })).unsure[0].why).toBe('choices');
    // The restore leaves the server's default modifier out.
    expect(restoreWaits(input({ ...stopped, defaultModifier: true, spec: { ...input(stopped).spec, skipDefaultResourceModifier: true } })).waits).toHaveLength(1);
  });
});

const dd = (name: string, pvc: string, phase: string, o: { node?: string; at?: string; message?: string; cancel?: boolean } = {}) =>
  obj('DataDownload', name, {
    metadata: { name, namespace: 'velero', labels: { 'velero.io/restore-name': 'r1' } },
    spec: { targetVolume: { namespace: 'shop', pvc }, ...(o.cancel ? { cancel: true } : {}) },
    status: { phase, acceptedTimestamp: o.at ?? '2026-12-29T10:00:00Z', message: o.message, ...(phase === 'Accepted' ? { acceptedByNode: o.node ?? 'n1' } : { node: o.node }) },
  });
const claim = (name: string, o: { node?: string; bound?: boolean; sc?: string; labels?: Record<string, string>; ns?: string } = {}) =>
  obj('PersistentVolumeClaim', name, {
    metadata: { name, namespace: o.ns ?? 'shop', annotations: o.node ? { 'volume.kubernetes.io/selected-node': o.node } : {}, labels: o.labels },
    spec: { storageClassName: o.sc ?? 'topolvm-provisioner' },
    status: { phase: o.bound ? 'Bound' : 'Pending' },
  });

describe('while a restore waits', () => {
  const live = (o: Partial<Parameters<typeof waitingVolumes>[0]> = {}) =>
    waitingVolumes({ downloads: [dd('d1', 'web-root', 'Accepted')], claims: [claim('web-root')], storageClasses: [LVM, CEPH], vms: [vm('web', ['web-root'], { running: false })], pods: [], veleroNs: 'velero', timeoutMs: 1_800_000, ...o });

  it('says the volume, its VM, the node agent that is held and until when', () => {
    const [w, ...rest] = live();
    expect(rest).toEqual([]);
    expect(w).toMatchObject({ name: 'd1', restore: 'r1', pvc: 'web-root', node: 'n1', vm: { name: 'web', running: false }, until: T('2026-12-29T10:30:00Z') });
    expect(waitingFor(w)).toBe('shop/web-root, a disk of the VM web');
    expect(wayOut(w, { vms: true, pods: true })).toMatch(/^The VM web is stopped.*Start it: the restore then goes on by itself/);
  });

  it('is silent when the volume does not wait for a pod, or Cellar cannot tell', () => {
    expect(live({ claims: [claim('web-root', { node: 'n1' })] })).toEqual([]);
    expect(live({ claims: [claim('web-root', { bound: true })] })).toEqual([]);
    expect(live({ claims: [claim('web-root', { sc: 'ceph-rbd' })] })).toEqual([]);
    // Velero already makes the volume (delayed binding ignored).
    expect(live({ claims: [claim('web-root'), claim('d1', { ns: 'velero' })] })).toEqual([]);
    expect(live({ claims: null })).toEqual([]);
    expect(live({ claims: [] })).toEqual([]);
    expect(live({ storageClasses: null })).toEqual([]);
    expect(live({ downloads: [dd('d1', 'web-root', 'InProgress')] })).toEqual([]);
    expect(live({ downloads: [dd('d1', 'web-root', 'Accepted', { cancel: true })] })).toEqual([]);
  });

  it('a volume of an app: a pod that has no node yet, or none', () => {
    const labels = { 'app.kubernetes.io/name': 'wiki' };
    const [none] = live({ vms: [], claims: [claim('web-root', { labels })] });
    expect(waitingFor(none)).toBe('shop/web-root, a volume of wiki');
    expect(wayOut(none, { vms: true, pods: true })).toMatch(/^No pod uses it\. Give it one/);
    expect(wayOut(none, { vms: false, pods: false })).toMatch(/^Give it a pod that mounts the claim.*If it is the disk of a VM, start that VM\.$/);
    const [pending] = live({ vms: [], pods: [pod('wiki-1', ['web-root'], { phase: 'Pending' })] });
    expect(wayOut(pending, { vms: true, pods: true })).toMatch(/^The pod shop\/wiki-1 uses it, but has no node yet/);
    const [started] = live({ vms: [vm('web', ['web-root'], { running: true })] });
    expect(wayOut(started, { vms: true, pods: true })).toMatch(/is started, but its pod has no node yet/);
  });

  it('what is held up behind it: ready on that node, or taken by none while every agent waits', () => {
    const all = [dd('d1', 'web-root', 'Accepted'), dd('d2', 'data', 'New'), dd('d3', 'db', 'Prepared', { node: 'n1' }), dd('d4', 'x', 'Prepared', { node: 'n2' }), dd('d5', 'y', 'InProgress', { node: 'n1' })];
    const w = live({ downloads: all, claims: [claim('web-root')] });
    expect(heldBehind(w, all, ['n1', 'n2']).map(d => d.metadata.name)).toEqual(['d3']);
    expect(heldBehind(w, all, ['n1']).map(d => d.metadata.name)).toEqual(['d2', 'd3']);
    expect(heldBehind([], all, ['n1'])).toEqual([]);
    expect(heldBehind(w, all, [])).toHaveLength(1);
  });

  it('of those, the ones that nothing uses either wait next, each with a time of its own', () => {
    const all = [dd('d1', 'web-root', 'Accepted'), dd('d2', 'db-root', 'New'), dd('d3', 'old', 'New'), dd('d4', 'data', 'New'), dd('d5', 'on', 'New'), dd('d6', 'ready', 'Prepared', { node: 'n1' })];
    const lists = { claims: ['db-root', 'old', 'data', 'on'].map(n => claim(n)), storageClasses: [LVM], vms: [vm('db', ['db-root'], { running: false }), vm('up', ['on'], { running: true })], pods: [pod('api-1', ['data'], { phase: 'Pending' })] };
    const next = waitNext(all.slice(1), lists);
    expect(next.map(w => w.name)).toEqual(['d2', 'd3']);
    expect(nextWords(next, '30 minutes')).toBe('Nothing uses shop/db-root (a disk of the VM db) and shop/old either: Velero waits for them next, 30 minutes for each. Start the VM shop/db and give shop/old a pod that mounts it now too.');
    expect(nextWords(next.slice(0, 1), '30 minutes')).toBe('Nothing uses shop/db-root (a disk of the VM db) either: Velero waits for it next, another 30 minutes. Start the VM shop/db now too.');
    expect(nextWords([], '30 minutes')).toBe('');
    // Without the lists of pods and VMs, nothing is said of a volume that no VM names.
    expect(waitNext(all.slice(1), { ...lists, pods: null }).map(w => w.name)).toEqual(['d2']);
    expect(waitNext(all.slice(1), { ...lists, vms: null })).toEqual([]);
  });

  it('what Velero gave up on, and how long it waits', () => {
    const failed = dd('d1', 'web-root', 'Failed', { message: 'error to expose snapshot: error to wait target PVC consumed, shop/web-root: error to wait for PVC: context deadline exceeded' });
    expect(gaveUpWaiting([failed, dd('d2', 'x', 'Failed', { message: 'disk full' })]).map(d => d.metadata.name)).toEqual(['d1']);
    expect(prepareTimeoutMs({})).toBe(1_800_000);
    expect(prepareTimeoutMs({ 'data-mover-prepare-timeout': '45m' })).toBe(2_700_000);
  });
});

describe('ignore delayed binding: VMs whose disks can be split', () => {
  it('two disks on a class that binds at first use; cannot tell when a claim is not found', () => {
    const vms = [vm('one', ['a']), vm('two', ['b', 'c']), vm('ceph', ['d', 'e']), vm('lost', ['b', 'z'])];
    const claims = [claim('a'), claim('b'), claim('c'), claim('d', { sc: 'ceph-rbd' }), claim('e', { sc: 'ceph-rbd' })];
    expect(splitDiskVms(vms, claims, [LVM, CEPH])).toEqual({ vms: ['shop/two'], unsure: ['shop/lost'] });
    expect(splitDiskVms(vms, null, [LVM, CEPH]).unsure).toEqual(['shop/two', 'shop/ceph', 'shop/lost']);
  });

  it('the settings say it, with the VMs here, and never an all-clear without the list', () => {
    const two = [vm('two', ['b', 'c'])];
    const claims = [claim('b'), claim('c')];
    expect(ignoreBindingWords(two, claims, [LVM], 3)).toMatchObject({ tone: 'warn', text: expect.stringMatching(/the VM stays Pending\. Here: shop\/two\.$/) });
    expect(ignoreBindingWords([vm('one', ['b'])], claims, [LVM], 3)).toMatchObject({ tone: 'idle', text: expect.stringMatching(/No VM here has more than one such disk now\.$/) });
    expect(ignoreBindingWords(null, claims, [LVM], 3)).toMatchObject({ tone: 'warn', text: expect.stringMatching(/Cellar cannot list the virtual machines here\.$/) });
    expect(ignoreBindingWords(two, null, [LVM], 3)).toMatchObject({ tone: 'warn', text: expect.stringMatching(/Cellar cannot tell for shop\/two\.$/) });
    expect(ignoreBindingWords(two, claims, [LVM], 1)).toMatchObject({ tone: 'idle', text: expect.stringMatching(/one node, so it cannot happen until another one joins\.$/) });
  });

  it('of a restore: from the contents, or the live VM the list names', () => {
    const volumes = [vol('a'), vol('b')];
    expect(restoreSplits(input({ volumes, contents: contents({ vms: [vm('web', ['a', 'b'])] }) }))).toEqual({ vms: ['shop/web'], unsure: false });
    expect(restoreSplits(input({ volumes, live: { vms: [vm('web', ['a', 'b'])], pods: [], claims: [] } }))).toEqual({ vms: ['shop/web'], unsure: false });
    expect(restoreSplits(input({ volumes }))).toEqual({ vms: [], unsure: true });
    expect(restoreSplits(input({ volumes: [vol('a')] }))).toEqual({ vms: [], unsure: false });
  });
});

describe('the words', () => {
  it('the warning names the VM and the volumes, what happens and what to do', () => {
    const w = waitWords(
      [
        { ...vol('web-root'), target: 'shop-2', vm: 'web' },
        { ...vol('web-data'), target: 'shop-2', vm: 'web' },
        { ...vol('old'), target: 'shop-2' },
      ],
      '30 minutes'
    );
    expect(w.title).toBe('This restore will wait: nothing uses 3 volumes it brings back');
    expect(w.items).toEqual(['The VM shop-2/web stays stopped after the restore: its disks web-root and web-data.', 'shop-2/old: no pod in the backup uses it.']);
    expect(w.happens).toMatch(/^The storage class topolvm-provisioner makes a volume only when .* Velero gives up on each of them after 30 minutes, and those that the same node takes wait one after the other: only then the restore ends, Partially failed.*The backup stays good\.$/);
    expect(waitWords([{ ...vol('old'), target: 'shop' }], '30 minutes').happens).toMatch(/After 30 minutes Velero gives up: the restore ends Partially failed, without the data of this volume\./);
    expect(w.todo).toBe('Start the VM shop-2/web while the restore runs, and stop it again when the restore has ended; give shop-2/old a pod that mounts it while the restore runs.');
  });

  it('what it cannot tell, with the stopped VMs that may own the volume', () => {
    const lines = unsureWords([{ ...vol('a'), target: 'shop', why: 'use', perhapsOf: ['web'] }, { ...vol('b'), target: 'shop', why: 'class' }], '30 minutes');
    expect(lines[0]).toBe("Cellar cannot tell from the backup's lists whether something uses shop/a after this restore. The VM shop/web was stopped when the backup was taken: this may be a disk of it.");
    expect(lines[1]).toMatch(/^No pod in the backup uses shop\/b, and Cellar cannot tell/);
    expect(lines).toHaveLength(3);
    expect(unsureWords([], '30 minutes')).toEqual([]);
  });
});

/** A tar as Go writes it: ustar headers, a prefix for a long path, a PAX record for one that does not fit. */
function tar(files: { path: string; body: string; pax?: boolean }[]): Uint8Array {
  const enc = new TextEncoder();
  const out: Uint8Array[] = [];
  const entry = (name: string, prefix: string, body: Uint8Array, type: string) => {
    const h = new Uint8Array(512);
    h.set(enc.encode(name), 0);
    h.set(enc.encode(`${body.length.toString(8).padStart(11, '0')}\0`), 124);
    h[156] = type.charCodeAt(0);
    h.set(enc.encode('ustar\0' + '00'), 257);
    h.set(enc.encode(prefix), 345);
    const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
    padded.set(body);
    out.push(h, padded);
  };
  for (const f of files) {
    if (f.pax) {
      const rec = ` path=${f.path}\n`;
      let n = rec.length;
      while (`${n}`.length + rec.length !== n) n = `${n}`.length + rec.length;
      entry('PaxHeaders.0/x', '', enc.encode(`${n}${rec}`), 'x');
      entry(f.path.slice(0, 100), '', enc.encode(f.body), '0');
    } else {
      const cut = f.path.length > 100 ? f.path.lastIndexOf('/', 99) : -1;
      entry(cut > 0 ? f.path.slice(cut + 1) : f.path, cut > 0 ? f.path.slice(0, cut) : '', enc.encode(f.body), '0');
    }
  }
  out.push(new Uint8Array(1024));
  const all = new Uint8Array(out.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of out) {
    all.set(x, at);
    at += x.length;
  }
  return all;
}

describe('a backup’s contents', () => {
  const json = (kind: string, name: string) => JSON.stringify({ kind, metadata: { name, namespace: 'shop' } });
  const long = `db-${'x'.repeat(90)}`;
  const file = tar([
    { path: 'metadata/version', body: '1.1.0\n' },
    { path: 'resources/pods/namespaces/shop/api-1.json', body: json('Pod', 'api-1') },
    { path: 'resources/pods/v1-preferredversion/namespaces/shop/api-1.json', body: json('Pod', 'api-1') },
    { path: 'resources/secrets/namespaces/shop/key.json', body: 'not json: never decoded' },
    { path: `resources/persistentvolumeclaims/namespaces/shop/${long}.json`, body: json('PersistentVolumeClaim', long), pax: true },
    { path: 'resources/virtualmachines.kubevirt.io/namespaces/shop/web.json', body: json('VirtualMachine', 'web') },
    { path: 'resources/statefulsets.apps/namespaces/shop/db.json', body: json('StatefulSet', 'db') },
  ]);

  it('reads the pods, claims, VMs and workloads once each, and leaves the rest alone', () => {
    const o = backupObjects(file);
    expect([o.pods, o.claims, o.vms, o.workloads].map(l => l.map(x => x.metadata.name))).toEqual([['api-1'], [long], ['web'], ['db']]);
  });

  it('a file that is not whole, or not a tar, is an error and not an empty answer', () => {
    expect(() => backupObjects(file.subarray(0, 1536))).toThrow(/end too early/);
    expect(() => backupObjects(new Uint8Array(2048).fill(65))).toThrow(/not a tar/);
  });
});
