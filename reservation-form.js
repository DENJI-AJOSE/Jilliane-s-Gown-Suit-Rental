(function () {
    'use strict';

    const TEMPLATE_PATH = new URL('reservation-form-template.docx?v=20261211-5', document.baseURI).href;
    const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const TEMPLATE_TAG_PATTERN = /\{(?:registrationNumber|referenceNumber|dateToday|name|address|cpNumber|fbAccount|item|specialNote|dateNeeded|reservationFee|pickupDate|returnDate|totalDue)\}/;

    let generatedDocumentBlob = null;
    let activeRegistrationId = null;
    let activeRegistrationNumber = null;
    let activeRegistrationRecord = null;
    let generationPending = false;
    let correctionMode = false;
    let correctionRequestId = null;
    let currentDownloadCount = 0;
    let pendingRequestId = null;

    function formatDateForForm(date) {
        return new Intl.DateTimeFormat('en-PH', { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
    }

    function formatInputDate(value) {
        if (!value) return '';
        const [year, month, day] = value.split('-').map(Number);
        if (!year || !month || !day) return '';
        return formatDateForForm(new Date(year, month - 1, day));
    }

    function inputDateFromStored(value) {
        if (!value) return '';
        const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        let date;
        if (match) date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        else {
            date = new Date(value);
            if (Number.isNaN(date.getTime())) return '';
        }
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function setStatus(message, type = '') {
        const status = document.getElementById('reservation-generator-status');
        if (!status) return;
        status.textContent = message;
        status.className = `reservation-generator-status${type ? ` ${type}` : ''}`;
    }

    function setModeMessage(message = '', type = '') {
        const node = document.getElementById('registration-generator-mode');
        if (!node) return;
        node.textContent = message;
        node.className = `registration-generator-mode${type ? ` ${type}` : ''}`;
    }

    function clearGeneratedDocument() {
        generatedDocumentBlob = null;
        const button = document.getElementById('reservation-download-button');
        if (button) button.disabled = true;
    }

    function collectReservationData(form) {
        const values = Object.fromEntries(new FormData(form).entries());
        const clean = value => String(value || '').trim();
        return {
            dateToday: formatDateForForm(new Date()),
            name: clean(values.name),
            address: clean(values.address),
            cpNumber: clean(values.cpNumber),
            fbAccount: clean(values.fbAccount),
            item: clean(values.item),
            specialNote: clean(values.specialNote),
            dateNeeded: formatInputDate(values.dateNeeded),
            reservationFee: clean(values.reservationFee),
            pickupDate: formatInputDate(values.pickupDate),
            returnDate: formatInputDate(values.returnDate),
            totalDue: clean(values.totalDue)
        };
    }

    function putStoredDataInForm(data) {
        const form = document.getElementById('reservation-document-form');
        ['name', 'address', 'cpNumber', 'fbAccount', 'item', 'specialNote', 'reservationFee', 'totalDue'].forEach(name => {
            const field = form.elements.namedItem(name);
            if (field) field.value = data?.[name] || '';
        });
        form.elements.namedItem('dateNeeded').value = inputDateFromStored(data?.dateNeeded);
        form.elements.namedItem('pickupDate').value = inputDateFromStored(data?.pickupDate);
        form.elements.namedItem('returnDate').value = inputDateFromStored(data?.returnDate);
        document.getElementById('reservation-date-today').value = data?.dateToday || formatDateForForm(new Date());
        clearGeneratedDocument();
    }

    function readTemplate() {
        return new Promise((resolve, reject) => {
            if (!window.PizZipUtils || typeof window.PizZipUtils.getBinaryContent !== 'function') {
                reject(new Error('The DOCX template loader is unavailable. Reload the page and try again.'));
                return;
            }
            window.PizZipUtils.getBinaryContent(TEMPLATE_PATH, (error, content) => {
                if (error) reject(new Error('Could not load the reservation template. Check that reservation-form-template.docx was uploaded with the website.'));
                else resolve(content);
            });
        });
    }

    function makeDocument(templateBinary, data, registrationNumber, copyMark = '') {
        const Docxtemplater = window.docxtemplater || window.Docxtemplater;
        if (!window.PizZip || !Docxtemplater) throw new Error('The document-generation libraries did not load. Reload the page and try again.');
        const zip = new window.PizZip(templateBinary);
        const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
        doc.render({
            ...data,
            registrationNumber: `${window.JillianeRegistrationSystem.formatNumber(registrationNumber)}${copyMark}`,
            referenceNumber: window.JillianeRegistrationSystem.formatNumber(registrationNumber)
        });
        const documentXml = doc.getZip().file('word/document.xml')?.asText() || '';
        if (TEMPLATE_TAG_PATTERN.test(documentXml)) throw new Error('The document still contains an unfilled template field. No file was generated.');
        return doc.getZip().generate({ type: 'blob', mimeType: DOCX_MIME_TYPE });
    }

    function makeSafeFileName(name, registrationNumber) {
        const safeName = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70);
        return `Ref#${window.JillianeRegistrationSystem.formatNumber(registrationNumber)}${safeName ? ` - ${safeName}` : ''}.docx`;
    }

    function downloadGeneratedDocument(name) {
        if (!generatedDocumentBlob) throw new Error('Generate the document before downloading it.');
        const url = URL.createObjectURL(generatedDocumentBlob);
        const link = document.createElement('a');
        link.href = url;
        link.download = makeSafeFileName(name, activeRegistrationNumber);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function newRequestId() {
        if (window.crypto?.randomUUID) return window.crypto.randomUUID();
        throw new Error('This browser cannot create a secure registration request. Use a current browser over HTTPS.');
    }

    async function reserveOrCorrectRegistration(data) {
        if (generationPending && activeRegistrationRecord) {
            if (JSON.stringify(data) === JSON.stringify(activeRegistrationRecord.data)) return activeRegistrationRecord;
            if (!correctionRequestId) correctionRequestId = newRequestId();
            return window.JillianeRegistrationSystem.correct(activeRegistrationId, data, correctionRequestId);
        }
        if (correctionMode && activeRegistrationId) {
            if (!correctionRequestId) correctionRequestId = newRequestId();
            return window.JillianeRegistrationSystem.correct(activeRegistrationId, data, correctionRequestId);
        }
        if (!pendingRequestId) pendingRequestId = newRequestId();
        const record = await window.JillianeRegistrationSystem.create(data, pendingRequestId);
        pendingRequestId = null;
        return record;
    }

    async function generateReservationDocument(event) {
        event.preventDefault();
        const form = document.getElementById('reservation-document-form');
        const generateButton = document.getElementById('reservation-generate-button');
        if (!form || !form.reportValidity()) return;
        const data = collectReservationData(form);
        clearGeneratedDocument();
        generateButton.disabled = true;
        const clearButton = document.getElementById('reservation-clear-button');
        clearButton.disabled = true;
        form.querySelectorAll('input, textarea').forEach(field => { field.disabled = true; });
        setStatus('Reserving the registration number and preparing the document…');
        try {
            const correctingCurrentRegistration = correctionMode;
            const record = await reserveOrCorrectRegistration(data);
            activeRegistrationId = record.id;
            activeRegistrationNumber = record.registration_number;
            activeRegistrationRecord = record;
            generationPending = true;
            const storedData = record.data || data;
            const templateBinary = await readTemplate();
            const copyMark = correctingCurrentRegistration ? ` (CORRECTED VERSION ${record.version})` : '';
            generatedDocumentBlob = makeDocument(templateBinary, storedData, activeRegistrationNumber, copyMark);
            await window.JillianeRegistrationSystem.markGenerated(activeRegistrationId, record.version);
            document.getElementById('reservation-download-button').disabled = false;
            currentDownloadCount = 0;
            generationPending = false;
            const number = window.JillianeRegistrationSystem.formatNumber(activeRegistrationNumber);
            setStatus(`Ref#${number} generated. Download the DOCX to print or save as PDF in Microsoft Word.`, 'success');
            setModeMessage(record.version > 1 ? `Corrected version ${record.version} of Ref#${number}. The previous version is retained in Registration History.` : '');
            correctionMode = correctingCurrentRegistration;
            correctionRequestId = null;
            window.JillianeRegistrationSystem.refreshHistory();
        } catch (error) {
            console.error('Registration form generation failed:', error);
            generatedDocumentBlob = null;
            document.getElementById('reservation-download-button').disabled = true;
            setStatus(error.message || 'The registration document could not be generated.', 'error');
            if (activeRegistrationId) setModeMessage('The reference number is already saved. Use Registration History to reprint it after correcting the issue.', 'error');
            window.JillianeRegistrationSystem.refreshHistory();
        } finally {
            form.querySelectorAll('input, textarea').forEach(field => { field.disabled = false; });
            clearButton.disabled = false;
            generateButton.disabled = false;
        }
    }

    async function downloadReservationDocument() {
        try {
            if (!generatedDocumentBlob) throw new Error('Generate the document before downloading it.');
            if (currentDownloadCount > 0) {
                const updated = await window.JillianeRegistrationSystem.reprint(activeRegistrationId);
                activeRegistrationRecord = updated;
                activeRegistrationNumber = updated.registration_number;
                putStoredDataInForm(updated.data || {});
                const templateBinary = await readTemplate();
                const copyMark = ` (REPRINTED COPY${updated.version > 1 ? ` VERSION ${updated.version}` : ''})`;
                generatedDocumentBlob = makeDocument(templateBinary, updated.data || {}, activeRegistrationNumber, copyMark);
                await window.JillianeRegistrationSystem.markGenerated(activeRegistrationId, updated.version);
                document.getElementById('reservation-download-button').disabled = false;
                downloadGeneratedDocument(updated.data?.name || '');
                setStatus(`Reprint of Ref#${window.JillianeRegistrationSystem.formatNumber(activeRegistrationNumber)} downloaded.`, 'success');
                window.JillianeRegistrationSystem.refreshHistory();
            } else {
                await window.JillianeRegistrationSystem.markGenerated(activeRegistrationId, activeRegistrationRecord.version);
                downloadGeneratedDocument(document.getElementById('reservation-name').value.trim());
            }
            currentDownloadCount = 1;
        } catch (error) { setStatus(error.message, 'error'); }
    }

    function clearReservationForm() {
        const form = document.getElementById('reservation-document-form');
        form.reset();
        document.getElementById('reservation-date-today').value = formatDateForForm(new Date());
        activeRegistrationId = null;
        activeRegistrationNumber = null;
        activeRegistrationRecord = null;
        generationPending = false;
        correctionMode = false;
        correctionRequestId = null;
        currentDownloadCount = 0;
        pendingRequestId = null;
        clearGeneratedDocument();
        setModeMessage('');
        setStatus('Form cleared. Date Today has been refreshed.');
    }

    function beginCorrection(record) {
        activeRegistrationId = record.id;
        activeRegistrationNumber = record.registration_number;
        activeRegistrationRecord = record;
        generationPending = false;
        correctionMode = true;
        correctionRequestId = null;
        currentDownloadCount = 0;
        pendingRequestId = null;
        putStoredDataInForm(record.data || {});
        setModeMessage(`Correcting Ref#${window.JillianeRegistrationSystem.formatNumber(record.registration_number)}. Generate Document saves a new version under the same number.`);
        setStatus('Update the renter information, then generate the corrected document.');
        document.getElementById('reservation-document-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.getElementById('reservation-name').focus({ preventScroll: true });
    }

    async function reprintRegistration(record) {
        activeRegistrationId = record.id;
        activeRegistrationNumber = record.registration_number;
        activeRegistrationRecord = record;
        generationPending = false;
        correctionMode = false;
        correctionRequestId = null;
        currentDownloadCount = 1;
        putStoredDataInForm(record.data || {});
        setModeMessage(`Reprinting Ref#${window.JillianeRegistrationSystem.formatNumber(record.registration_number)}. Its number remains unchanged.`);
        const templateBinary = await readTemplate();
        const copyMark = ` (REPRINTED COPY${record.version > 1 ? ` VERSION ${record.version}` : ''})`;
        generatedDocumentBlob = makeDocument(templateBinary, record.data || {}, activeRegistrationNumber, copyMark);
        await window.JillianeRegistrationSystem.markGenerated(activeRegistrationId, record.version);
        document.getElementById('reservation-download-button').disabled = false;
        downloadGeneratedDocument(record.data?.name || '');
        setStatus(`Ref#${window.JillianeRegistrationSystem.formatNumber(activeRegistrationNumber)} reprinted and downloaded.`, 'success');
        document.getElementById('reservation-document-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    window.JillianeReservationForm = { beginCorrection, reprint: reprintRegistration };

    document.addEventListener('DOMContentLoaded', function () {
        const form = document.getElementById('reservation-document-form');
        if (!form) return;
        document.getElementById('reservation-date-today').value = formatDateForForm(new Date());
        form.addEventListener('submit', generateReservationDocument);
        form.addEventListener('input', function () {
            if (pendingRequestId) pendingRequestId = null;
            if (correctionRequestId) correctionRequestId = null;
            if (generatedDocumentBlob) {
                clearGeneratedDocument();
                setStatus('Form changed. Generate the document again before downloading it.');
            }
        });
        document.getElementById('reservation-download-button').addEventListener('click', downloadReservationDocument);
        document.getElementById('reservation-clear-button').addEventListener('click', clearReservationForm);
    });
})();
