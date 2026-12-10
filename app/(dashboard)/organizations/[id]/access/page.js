'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

/**
 * Organization Access — member permission grants (Phase E).
 *
 * Platform-admin console surface over the same caller-verified sso-worker
 * RPCs the apps use. The signed-in platform admin must also hold
 * access.manage in this organization; otherwise the RPC denies and the
 * page shows the denial. Grants are additive and apply on the member's
 * next token refresh.
 */
async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body.data ?? body;
}

export default function OrganizationAccessPage() {
  const { id: orgId } = useParams();
  const [members, setMembers] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [selectedMembershipId, setSelectedMembershipId] = useState('');
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);
  const [busyKey, setBusyKey] = useState(null);

  const loadMembers = useCallback(async () => {
    const result = await fetchJson(`/api/organizations/${orgId}/access`);
    setMembers(result.members ?? []);
  }, [orgId]);

  useEffect(() => {
    (async () => {
      try {
        const [catalogResult] = await Promise.all([
          fetchJson(`/api/organizations/${orgId}/access?catalog=1`),
          loadMembers(),
        ]);
        setCatalog(catalogResult.permissions ?? []);
      } catch (err) {
        setError(err.message);
      }
    })();
  }, [orgId, loadMembers]);

  useEffect(() => {
    if (!selectedMembershipId) return;
    (async () => {
      try {
        setDetail(await fetchJson(`/api/organizations/${orgId}/access?membershipId=${selectedMembershipId}`));
      } catch (err) {
        setError(err.message);
      }
    })();
  }, [orgId, selectedMembershipId]);

  const toggle = async (permissionKey, granted) => {
    setBusyKey(permissionKey);
    setError(null);
    try {
      await fetchJson(`/api/organizations/${orgId}/access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: granted ? 'revoke' : 'grant', membershipId: selectedMembershipId, permissionKey }),
      });
      setDetail(await fetchJson(`/api/organizations/${orgId}/access?membershipId=${selectedMembershipId}`));
      await loadMembers();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const grantByKey = new Map((detail?.grants ?? []).map((g) => [g.permissionKey, g]));

  return (
    <div className="p-6">
      <h1 className="text-xl font-semibold">Organization access</h1>
      <p className="mt-1 text-sm text-gray-500">
        Grant selected extra permissions to this organization&apos;s members. Changes apply on each
        member&apos;s next token refresh. You must hold access.manage in this organization.
      </p>

      {error && <p className="mt-4 rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <label className="mt-6 block text-sm font-medium" htmlFor="access-member-picker">Member</label>
      <select
        id="access-member-picker"
        className="mt-1 block w-full max-w-md rounded border px-3 py-2 text-sm"
        value={selectedMembershipId}
        onChange={(e) => setSelectedMembershipId(e.target.value)}
      >
        <option value="">Select a member…</option>
        {members.map((m) => (
          <option key={m.membershipId} value={m.membershipId}>
            {m.userId} ({(m.roles ?? []).join(', ') || 'no role'})
          </option>
        ))}
      </select>

      {detail && (
        <div className="mt-6 space-y-4">
          {catalog.map((perm) => {
            const inherited = (detail.defaults ?? []).includes(perm.key);
            const grant = grantByKey.get(perm.key);
            const granted = !!grant && !inherited;
            return (
              <div key={perm.key} className="flex max-w-xl items-center justify-between rounded border px-3 py-2">
                <span className="text-sm">
                  <span className="font-medium">{perm.label}</span>{' '}
                  <span className="text-gray-400">({perm.key})</span>
                  {inherited && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-700">from role</span>}
                  {granted && grant.stale && (
                    <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">grantor no longer has this</span>
                  )}
                </span>
                {inherited ? (
                  <span className="text-xs text-gray-400">included</span>
                ) : (
                  <button
                    type="button"
                    disabled={busyKey === perm.key}
                    onClick={() => toggle(perm.key, granted)}
                    className={`rounded px-3 py-1 text-sm font-medium ${granted ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'} disabled:opacity-50`}
                  >
                    {busyKey === perm.key ? '…' : granted ? 'Revoke' : 'Grant'}
                  </button>
                )}
              </div>
            );
          })}
          {catalog.length === 0 && <p className="text-sm text-gray-500">No grantable permissions for your role in this organization.</p>}
        </div>
      )}
    </div>
  );
}
