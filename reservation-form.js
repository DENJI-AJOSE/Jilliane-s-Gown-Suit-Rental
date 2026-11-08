(function () {
    'use strict';

    const TEMPLATE_PATH = new URL('reservation-form-template.docx', document.baseURI).href;
    const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const TEMPLATE_TAG_PATTERN = /\{(?:dateToday|name|address|cpNumber|fbAccount|item|specialNote|dateNeeded|reservationFee|pickupDate|returnDate|totalDue)\}/;

    let generatedDocumentBlob = null;

    function formatDateForForm(date) {
        return new Intl.DateTimeFormat('en-PH', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        }).format(date);
    }

    function formatInputDate(value) {
        if (!value) return '';

        const [year, month, day] = value.split('-').map(Number);
        if (!year || !month || !day) return '';

        return formatDateForForm(new Date(year, month - 1, day));
    }

    function setStatus(message, type = '') {
        const status = document.getElementById('reservation-generator-status');
        if (!status) return;

        status.textContent = message;
        status.className = `reservation-generator-status${type ? ` ${type}` : ''}`;
    }

    function clearGeneratedDocument() {
        generatedDocumentBlob = null;
        const downloadButton = document.getElementById('reservation-download-button');
        if (downloadButton) downloadButton.disabled = true;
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

    function readTemplate() {
        return new Promise((resolve, reject) => {
            if (!window.PizZipUtils || typeof window.PizZipUtils.getBinaryContent !== 'function') {
                reject(new Error('The DOCX template loader is unavailable. Reload the page and try again.'));
                return;
            }

            window.PizZipUtils.getBinaryContent(TEMPLATE_PATH, (error, content) => {
                if (error) {
                    reject(new Error('Could not load the reservation template. Check that reservation-form-template.docx was uploaded with the website.'));
                    return;
                }
                resolve(content);
            });
        });
    }

    function makeDocument(templateBinary, data) {
        const Docxtemplater = window.docxtemplater || window.Docxtemplater;
        if (!window.PizZip || !Docxtemplater) {
            throw new Error('The document-generation libraries did not load. Reload the page and try again.');
        }

        const zip = new window.PizZip(templateBinary);
        const doc = new Docxtemplater(zip, {
            paragraphLoop: true,
            linebreaks: true
        });

        doc.render(data);

        const documentXml = doc.getZip().file('word/document.xml')?.asText() || '';
        if (TEMPLATE_TAG_PATTERN.test(documentXml)) {
            throw new Error('The document still contains an unfilled template field. No file was generated.');
        }

        return doc.getZip().generate({
            type: 'blob',
            mimeType: DOCX_MIME_TYPE
        });
    }

    function makeSafeFileName(name) {
        const safeName = name
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 70);

        return `Reservation Form${safeName ? ` - ${safeName}` : ''}.docx`;
    }

    async function generateReservationDocument(event) {
        event.preventDefault();

        const form = document.getElementById('reservation-document-form');
        const generateButton = document.getElementById('reservation-generate-button');
        const downloadButton = document.getElementById('reservation-download-button');
        if (!form || !form.reportValidity()) return;

        clearGeneratedDocument();
        generateButton.disabled = true;
        setStatus('Generating the DOCX in this browser…');

        try {
            const data = collectReservationData(form);
            const templateBinary = await readTemplate();
            generatedDocumentBlob = makeDocument(templateBinary, data);
            downloadButton.disabled = false;
            setStatus('Document generated. Download it, then open it in Word to print or save as PDF.', 'success');
        } catch (error) {
            console.error('Reservation form generation failed:', error);
            generatedDocumentBlob = null;
            downloadButton.disabled = true;
            setStatus(error.message || 'The reservation document could not be generated.', 'error');
        } finally {
            generateButton.disabled = false;
        }
    }

    function downloadReservationDocument() {
        if (!generatedDocumentBlob) {
            setStatus('Generate the document before downloading it.', 'error');
            return;
        }

        const name = document.getElementById('reservation-name').value.trim();
        const url = URL.createObjectURL(generatedDocumentBlob);
        const link = document.createElement('a');
        link.href = url;
        link.download = makeSafeFileName(name);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function clearReservationForm() {
        const form = document.getElementById('reservation-document-form');
        form.reset();
        document.getElementById('reservation-date-today').value = formatDateForForm(new Date());
        clearGeneratedDocument();
        setStatus('Form cleared. Date Today has been refreshed.');
    }

    document.addEventListener('DOMContentLoaded', () => {
        const form = document.getElementById('reservation-document-form');
        if (!form) return;

        document.getElementById('reservation-date-today').value = formatDateForForm(new Date());
        form.addEventListener('submit', generateReservationDocument);
        form.addEventListener('input', () => {
            if (generatedDocumentBlob) {
                clearGeneratedDocument();
                setStatus('Form changed. Generate the document again before downloading.');
            }
        });
        document.getElementById('reservation-download-button').addEventListener('click', downloadReservationDocument);
        document.getElementById('reservation-clear-button').addEventListener('click', clearReservationForm);
    });
})();
