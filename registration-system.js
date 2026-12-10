(function () {
    'use strict';

    const dbConfig = window.DB_CONFIG || {};
    const restBase = dbConfig.supabaseUrl ? `${dbConfig.supabaseUrl.replace(/\/$/, '')}/rest/v1` : '';
    const list = document.getElementById('registration-history-list');
    const status = document.getElementById('registration-history-status');
    const refreshButton = document.getElementById('registration-history-refresh');

    function setStatus(message, error = false) {
        if (!status) return;
        status.textContent = message;
        status.classList.toggle('error', error);
    }

    function adminHeaders() {
        if (!restBase || typeof window.getAdminDatabaseHeaders !== 'function') {
            throw new Error('Supabase admin sign-in is required.');
        }
        return window.getAdminDatabaseHeaders();
    }

    async function rpc(name, body) {
        const response = await fetch(`${restBase}/rpc/${name}`, {
            method: 'POST',
            headers: adminHeaders(),
            body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
            throw new Error(payload?.message || payload?.hint || `Supabase rejected ${name} (${response.status}).`);
        }
        return payload;
    }

    function formatNumber(number) {
        return String(number).padStart(4, '0');
    }

    function escapeFilter(value) {
        return encodeURIComponent(value);
    }

    async function getJson(path) {
        const response = await fetch(`${restBase}/${path}`, { headers: adminHeaders() });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
            throw new Error(payload?.message || `Unable to load registration history (${response.status}).`);
        }
        return payload;
    }

    async function loadAllRegistrations() {
        const records = [];
        const batchSize = 1000;
        for (let offset = 0; ; offset += batchSize) {
            const batch = await getJson(`registrations?select=*&order=registration_number.desc&limit=${batchSize}&offset=${offset}`);
            records.push(...batch);
            if (batch.length < batchSize) return records;
        }
    }

    function createText(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.textContent = text || '';
        return node;
    }

    function appendDataFields(container, data) {
        const labels = {
            dateToday: 'Registration date', name: 'Renter', address: 'Address', cpNumber: 'CP number',
            fbAccount: 'Facebook account', item: 'Item', specialNote: 'Special note', dateNeeded: 'Date needed',
            reservationFee: 'Reservation fee', pickupDate: 'Pick-up date', returnDate: 'Return date', totalDue: 'Total due upon pick-up'
        };
        const grid = document.createElement('dl');
        grid.className = 'registration-data-grid';
        Object.entries(labels).forEach(function ([key, label]) {
            const value = data?.[key];
            if (!value) return;
            const pair = document.createElement('div');
            pair.append(createText('dt', '', label), createText('dd', '', value));
            grid.append(pair);
        });
        container.append(grid);
    }

    function showDate(value) {
        if (!value) return '—';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat('en-PH', {
            dateStyle: 'medium', timeStyle: value.includes('T') ? 'short' : undefined
        }).format(date);
    }

    function renderAuditPanel(container, record) {
        const details = document.createElement('details');
        details.className = 'registration-audit-details';
        const summary = document.createElement('summary');
        summary.textContent = 'Registration details and history';
        const content = document.createElement('div');
        content.className = 'registration-audit-content';
        details.append(summary, content);
        details.addEventListener('toggle', async function () {
            if (!details.open || details.dataset.loaded === 'true') return;
            details.dataset.loaded = 'true';
            content.append(createText('p', '', 'Loading history…'));
            try {
                const id = escapeFilter(record.id);
                const [versions, events] = await Promise.all([
                    getJson(`registration_versions?select=*&registration_id=eq.${id}&order=version.desc`),
                    getJson(`registration_audit?select=*&registration_id=eq.${id}&order=occurred_at.desc`)
                ]);
                content.replaceChildren();
                appendDataFields(content, record.data);
                if (!versions.length && !events.length) {
                    content.append(createText('p', '', 'No earlier versions or activity recorded.'));
                    return;
                }
                versions.forEach(function (version) {
                    const snapshot = document.createElement('div');
                    snapshot.className = 'registration-version-snapshot';
                    snapshot.append(createText('p', 'registration-audit-line',
                        `Previous version ${version.version}, saved ${showDate(version.captured_at)} by ${version.captured_by_email || 'admin'}`));
                    appendDataFields(snapshot, version.data);
                    content.append(snapshot);
                });
                events.forEach(function (event) {
                    let extra = '';
                    if (event.event_type === 'voided') extra = ` — ${event.details?.reason || record.void_reason || ''}`;
                    if (event.event_type === 'reprinted') extra = ` — copy ${event.details?.reprint_count || ''}`;
                    content.append(createText('p', 'registration-audit-line',
                        `${event.event_type.toUpperCase()} · ${showDate(event.occurred_at)} · ${event.actor_email || 'admin'}${extra}`));
                });
            } catch (error) {
                content.replaceChildren(createText('p', 'error', error.message));
            }
        });
        container.append(details);
    }

    function renderRegistration(record) {
        const card = document.createElement('article');
        card.className = 'registration-history-item';
        const top = document.createElement('div');
        top.className = 'registration-history-item-top';
        const identity = document.createElement('div');
        identity.append(
            createText('strong', 'registration-history-number', `Registration No. ${formatNumber(record.registration_number)}`),
            createText('span', 'registration-history-renter', record.data?.name || 'Unnamed renter')
        );
        const state = createText('span', `registration-status registration-status-${record.status}`, record.status.toUpperCase());
        top.append(identity, state);

        const item = createText('p', 'registration-history-item-name', record.data?.item || 'No item entered');
        const meta = document.createElement('div');
        meta.className = 'registration-history-meta';
        [
            `Created ${showDate(record.created_at)}`,
            `By ${record.created_by_email || 'admin'}`,
            `Version ${record.version}`,
            `Reprints ${record.reprint_count}`,
            record.document_generated_at ? `DOCX generated ${showDate(record.document_generated_at)}` : 'DOCX not generated yet'
        ].forEach(text => meta.append(createText('span', '', text)));
        if (record.modified_at) meta.append(createText('span', '', `Last corrected ${showDate(record.modified_at)} by ${record.last_modified_by_email || 'admin'}`));
        if (record.status === 'void') meta.append(createText('span', 'registration-void-reason', `Void reason: ${record.void_reason || 'Not supplied'}`));

        const actions = document.createElement('div');
        actions.className = 'registration-history-actions';
        const voided = record.status === 'void';
        const reprint = createText('button', 'admin-btn', 'Reprint');
        reprint.type = 'button'; reprint.disabled = voided;
        reprint.addEventListener('click', async function () {
            reprint.disabled = true;
            try {
                const updated = await window.JillianeRegistrationSystem.reprint(record.id);
                await window.JillianeReservationForm.reprint(updated);
                await refreshHistory();
            } catch (error) {
                setStatus(error.message, true);
            } finally { reprint.disabled = voided; }
        });
        const correct = createText('button', 'admin-btn-cancel', 'Correct');
        correct.type = 'button'; correct.disabled = voided;
        correct.addEventListener('click', function () {
            window.JillianeReservationForm.beginCorrection(record);
        });
        const voidButton = createText('button', 'admin-btn-cancel', 'Void');
        voidButton.type = 'button'; voidButton.disabled = voided;
        voidButton.addEventListener('click', function () { openVoidDialog(record); });
        actions.append(reprint, correct, voidButton);
        card.append(top, item, meta, actions);
        renderAuditPanel(card, record);
        return card;
    }

    async function refreshHistory() {
        if (!list) return;
        if (refreshButton) refreshButton.disabled = true;
        setStatus('Loading shared registration history…');
        try {
            const records = await loadAllRegistrations();
            list.replaceChildren();
            if (!records.length) {
                list.append(createText('p', 'registration-history-empty', 'No registrations have been generated yet.'));
            } else {
                records.forEach(record => list.append(renderRegistration(record)));
            }
            setStatus(`${records.length} registration${records.length === 1 ? '' : 's'} loaded.`);
        } catch (error) {
            setStatus(error.message, true);
            list.replaceChildren(createText('p', 'registration-history-empty',
                'Unable to load registration history. Confirm that the SQL setup is complete and this admin account has the registration_admin claim.'));
        } finally {
            if (refreshButton) refreshButton.disabled = false;
        }
    }

    function openVoidDialog(record) {
        const dialog = document.getElementById('registration-void-dialog');
        if (!dialog) return;
        dialog.dataset.registrationId = record.id;
        document.getElementById('registration-void-number').textContent = formatNumber(record.registration_number);
        document.getElementById('registration-void-reason').value = '';
        document.getElementById('registration-void-error').textContent = '';
        dialog.showModal();
    }

    function setupVoidDialog() {
        const dialog = document.getElementById('registration-void-dialog');
        const form = document.getElementById('registration-void-form');
        if (!dialog || !form) return;
        document.getElementById('registration-void-cancel').addEventListener('click', () => dialog.close());
        form.addEventListener('submit', async function (event) {
            event.preventDefault();
            const reason = document.getElementById('registration-void-reason').value.trim();
            const error = document.getElementById('registration-void-error');
            if (!reason) {
                error.textContent = 'Enter a reason before voiding this registration.';
                return;
            }
            const confirmButton = document.getElementById('registration-void-confirm');
            confirmButton.disabled = true;
            try {
                await rpc('void_registration', {
                    p_registration_id: dialog.dataset.registrationId,
                    p_reason: reason
                });
                dialog.close();
                await refreshHistory();
            } catch (requestError) {
                error.textContent = requestError.message;
            } finally { confirmButton.disabled = false; }
        });
    }

    window.JillianeRegistrationSystem = {
        create: (data, requestId) => rpc('create_registration', { p_data: data, p_request_id: requestId }),
        correct: (id, data, requestId) => rpc('correct_registration', {
            p_registration_id: id, p_data: data, p_request_id: requestId
        }),
        reprint: id => rpc('reprint_registration', { p_registration_id: id }),
        markGenerated: (id, expectedVersion) => rpc('mark_registration_generated', {
            p_registration_id: id, p_expected_version: expectedVersion
        }),
        formatNumber,
        refreshHistory
    };

    document.addEventListener('DOMContentLoaded', function () {
        setupVoidDialog();
        if (refreshButton) refreshButton.addEventListener('click', refreshHistory);
        if (list) refreshHistory();
    });
})();
