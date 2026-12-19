import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import type { InstallState } from '../api/velero';
import { InstallGate } from './Gate';

// The states Cellar shows instead of a view: they never render on a cluster that runs Velero.

const state = vi.hoisted(() => ({ v: null as unknown }));
// The real provider pulls Headlamp's resource classes, which tests cannot load: the gate only reads these.
vi.mock('../api/velero', () => ({ useVelero: () => state.v }));

function show(install: InstallState, k4all = false) {
  state.v = { install, capabilities: { velero: install.status !== 'notInstalled', dataMover: null, snapshots: null, kubevirt: null, k4all }, refresh: () => undefined };
  return render(
    <MemoryRouter>
      <InstallGate install={install} />
    </MemoryRouter>
  );
}

describe('InstallGate', () => {
  it('says what to install when Velero is not there', () => {
    show({ status: 'notInstalled' });
    expect(screen.getByRole('heading', { name: 'Velero is not installed' })).toBeTruthy();
    expect(screen.getByText(/Cellar finds Velero on its own/)).toBeTruthy();
  });

  it('on k4all, points at the addon instead', () => {
    show({ status: 'notInstalled' }, true);
    expect(screen.getByText('Backups are off on this cluster')).toBeTruthy();
    expect(screen.getByText('/k4all/settings/backup')).toBeTruthy();
  });

  it('says how far k4all is with installing it, not that backups are off', () => {
    show({ status: 'notInstalled', k4all: [{ name: 'velero', state: 'running' }, { name: 'cellar', state: 'waiting' }] }, true);
    expect(screen.getByRole('heading', { name: 'k4all is installing Velero' })).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['veleroBeing installed', 'cellarNot installed yet']);
    expect(screen.queryByText('Backups are off on this cluster')).toBeNull();
  });

  it('a server that k4all is still installing is not missing', () => {
    show({ status: 'noServer', reason: 'No Deployment running velero/velero.', k4all: [{ name: 'velero', state: 'failed', message: 'dial tcp: no such host' }] }, true);
    expect(screen.getByRole('heading', { name: 'k4all could not install Velero yet' })).toBeTruthy();
    expect(screen.getByText('dial tcp: no such host')).toBeTruthy();
  });

  it('a server that is not there once k4all is done is missing', () => {
    show({ status: 'noServer', reason: 'No Deployment running velero/velero.' }, true);
    expect(screen.getByText('Velero is installed, but its server is missing')).toBeTruthy();
  });

  it('a role that cannot look is "cannot find", with a namespace field', () => {
    show({ status: 'unknown', reason: 'Your role cannot list Deployments.' });
    expect(screen.getByText('Cellar cannot find Velero')).toBeTruthy();
    expect(screen.getByLabelText("Velero's namespace")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('CRDs without a server say so', () => {
    show({ status: 'noServer', reason: 'No Deployment running velero/velero.' });
    expect(screen.getByText('Velero is installed, but its server is missing')).toBeTruthy();
    expect(screen.getByText('No Deployment running velero/velero.')).toBeTruthy();
  });

  it('shows nothing once Velero is found', () => {
    const { container } = show({ status: 'ready', namespace: 'velero', candidates: ['velero'], foundBy: 'deployment' });
    expect(container.textContent).toBe('');
  });
});
