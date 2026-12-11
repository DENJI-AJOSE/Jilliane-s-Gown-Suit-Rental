(function () {
    'use strict';

    document.addEventListener('DOMContentLoaded', function () {
        const shell = document.getElementById('admin-modal');
        if (!shell) return;

        const navItems = Array.from(shell.querySelectorAll('[data-admin-view]'));
        const panels = Array.from(shell.querySelectorAll('[data-admin-view-panel]'));
        const title = document.getElementById('admin-view-title');
        const toggle = document.getElementById('admin-sidebar-toggle');
        const backdrop = document.getElementById('admin-sidebar-backdrop');

        function closeSidebar() {
            shell.classList.remove('sidebar-open');
            if (toggle) toggle.setAttribute('aria-expanded', 'false');
        }

        function showView(name) {
            panels.forEach(function (panel) {
                const active = panel.dataset.adminViewPanel === name;
                panel.hidden = !active;
                panel.classList.toggle('active', active);
            });

            navItems.forEach(function (item) {
                const active = item.dataset.adminView === name;
                item.classList.toggle('active', active);
                if (active) item.setAttribute('aria-current', 'page');
                else item.removeAttribute('aria-current');
            });

            const selected = navItems.find(function (item) {
                return item.dataset.adminView === name;
            });
            const selectedLabel = selected && selected.querySelector('span:last-child');
            if (title && selectedLabel) title.textContent = selectedLabel.textContent.trim();

            const main = document.getElementById('admin-main-content');
            if (main) main.scrollTop = 0;
            closeSidebar();
            if (name === 'reservation-history') window.JillianeRegistrationSystem?.refreshHistory();
        }

        navItems.forEach(function (item) {
            item.addEventListener('click', function () {
                showView(item.dataset.adminView);
            });
        });

        shell.querySelectorAll('[data-admin-view-link]').forEach(function (item) {
            item.addEventListener('click', function () {
                showView(item.dataset.adminViewLink);
            });
        });

        if (toggle) {
            toggle.addEventListener('click', function () {
                const open = shell.classList.toggle('sidebar-open');
                toggle.setAttribute('aria-expanded', String(open));
            });
        }
        if (backdrop) backdrop.addEventListener('click', closeSidebar);
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape') closeSidebar();
        });

        const dashboardObserver = new MutationObserver(function () {
            if (shell.style.display === 'flex') {
                showView('dashboard');
                window.JillianeRegistrationSystem?.refreshHistory();
            }
        });
        dashboardObserver.observe(shell, { attributes: true, attributeFilter: ['style'] });
    });
})();
