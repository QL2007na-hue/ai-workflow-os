/**
 * JSON Viewer — collapsible tree for JSON objects.
 * Exposes renderJSON(element, data) globally.
 */
(function () {
    function renderJSON(container, data) {
        container.innerHTML = '';
        container.appendChild(buildNode(data, 0));
    }

    function buildNode(value, depth) {
        if (value === null) return span('null', 'json-null');
        if (typeof value === 'boolean') return span(String(value), 'json-boolean');
        if (typeof value === 'number') return span(String(value), 'json-number');
        if (typeof value === 'string') {
            // Truncate long strings
            const display = value.length > 200
                ? JSON.stringify(value.substring(0, 200)) + '...' + '"'
                : JSON.stringify(value);
            return span(display, 'json-string');
        }

        if (Array.isArray(value)) {
            return buildCollection('[', ']', value, depth, (v, i) => buildNode(v, depth + 1));
        }

        if (typeof value === 'object') {
            const keys = Object.keys(value);
            return buildCollection('{', '}', keys, depth, (k) => {
                const frag = document.createDocumentFragment();
                frag.appendChild(span(JSON.stringify(k) + ': ', 'json-key'));
                frag.appendChild(buildNode(value[k], depth + 1));
                return frag;
            });
        }

        return span(String(value), '');
    }

    function buildCollection(open, close, items, depth, itemFn) {
        const wrapper = document.createElement('span');
        wrapper.className = 'json-collection';

        // Toggle button
        const toggle = document.createElement('span');
        toggle.className = 'json-toggle';
        toggle.textContent = '▼ ';
        toggle.style.cursor = 'pointer';
        toggle.style.color = 'var(--text-dim)';

        const bracket = span(open, '');
        wrapper.appendChild(toggle);
        wrapper.appendChild(bracket);

        const body = document.createElement('span');
        body.className = 'json-collection-body';
        body.style.display = 'block';
        body.style.paddingLeft = '16px';

        const count = Array.isArray(items) ? items.length : items.length;
        for (let i = 0; i < count; i++) {
            const item = Array.isArray(items) ? itemFn(items[i], i) : itemFn(items[i]);
            body.appendChild(item);
            if (i < count - 1) {
                body.appendChild(span(',', ''));
            }
            body.appendChild(document.createTextNode('\n'));
        }

        const closeBracket = span(close, '');
        wrapper.appendChild(body);
        wrapper.appendChild(closeBracket);

        // Toggle behavior
        toggle.addEventListener('click', () => {
            const isCollapsed = body.style.display === 'none';
            body.style.display = isCollapsed ? 'block' : 'none';
            toggle.textContent = isCollapsed ? '▼ ' : '▶ ';
        });

        return wrapper;
    }

    function span(text, className) {
        const el = document.createElement('span');
        el.textContent = text;
        if (className) el.className = className;
        return el;
    }

    window.renderJSON = renderJSON;
})();
