/**
 * Copy-ready connector blocks for the admin page's Connect tab (FR-6.36).
 *
 * The hub address and a minted token exist only in the browser, so the blocks are filled and escaped
 * there: this module exports that browser code as a string, like the `ADMIN_SCRIPT_PART_n` constants,
 * and the unit test evaluates it. Every value is escaped for the syntax of its target (shell, HTML
 * attribute, JSON, JavaScript). `notes` holds i18n keys, never text.
 *
 * A token appears only in the connection block, the extension fields and the two MCP blocks. The shared secret is never
 * known to the page; its blocks carry `<SHARED_SECRET>`.
 */
export const CONNECT_SCRIPT = String.raw`
var bpConnect = (function () {
  var TOKEN_ENV = 'BLUEPENCIL_TOKEN';
  var SECRET_ENV = 'BLUEPENCIL_AUTH_SECRET';
  var SECRET_HEADER = 'x-bluepencil-auth';
  var BUNDLE_FILE = 'bluepencil-bundle.json';
  // The extension refuses a larger pasted block.
  var BLOCK_LIMIT = 64 * 1024;

  // The extension refuses control characters in names.
  function oneLine(value) {
    return String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, '');
  }

  function trimSlashes(value) {
    return value.replace(/\/+$/, '');
  }

  function baseFromAdminUrl(href) {
    var url = new URL(href);
    var index = url.pathname.lastIndexOf('/admin');
    return url.origin + trimSlashes(index === -1 ? url.pathname : url.pathname.slice(0, index));
  }

  function sh(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function attr(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // A JavaScript string literal that stays inert inside an inline <script> element.
  function js(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c');
  }

  function json(value) {
    return JSON.stringify(value, null, 2);
  }

  // Federation instance ids are [a-z0-9._-], 1-64 characters; "self" and "all" are selectors.
  function instanceId(app) {
    var id = app.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64);
    return id === '' || id === 'self' || id === 'all' ? 'hub' : id;
  }

  function blocks(input) {
    var base = trimSlashes(input.base);
    var app = input.app;
    var credential = input.credential;
    var token = credential === 'token' ? input.token : null;
    var notes = [];

    // header: name and value for the MCP CLI; configValue: the value written to .mcp.json.
    var header = null;
    var extensionCredential = null;
    var curlHeader = '';
    var initHeaders = '';
    var envName = '';
    var placeholder = '';
    if (credential === 'token') {
      extensionCredential = token || '<TOKEN>';
      header = {
        name: 'Authorization',
        value: 'Bearer ' + extensionCredential,
        configValue: 'Bearer ' + (token || '$' + '{' + TOKEN_ENV + '}')
      };
      // Double quotes, so the shell expands the variable.
      curlHeader = ' -H "Authorization: Bearer $' + TOKEN_ENV + '"';
      initHeaders = '    headers: () => ({ Authorization: \u0060Bearer $' + '{getToken()}\u0060 }),\n';
      envName = TOKEN_ENV;
      placeholder = '<TOKEN>';
    } else if (credential === 'secret') {
      extensionCredential = '<SHARED_SECRET>';
      header = { name: SECRET_HEADER, value: extensionCredential, configValue: extensionCredential };
      curlHeader = ' -H ' + sh(SECRET_HEADER + ': ' + extensionCredential);
      initHeaders = "    headers: () => ({ '" + SECRET_HEADER + "': getSecret() }),\n";
      envName = SECRET_ENV;
      placeholder = '<SHARED_SECRET>';
    }

    // The options page has one form per block: the connection (hub and credential) is saved first,
    // then a profile (app and environment) that uses it.
    var extension = {
      connection: [
        { field: 'endpoint', value: base },
        { field: 'auth', value: credential }
      ].concat(extensionCredential === null ? [] : [{ field: 'token', value: extensionCredential }]),
      profile: [
        { field: 'appName', value: app },
        { field: 'environment', value: input.environment }
      ]
    };
    if (input.oidc && credential === 'none') notes.push('connectNoteExtensionOidc');

    // What Paste connection on the options page reads. It treats a <...> placeholder as missing.
    var connection = { bluepencilConnection: 1, endpoint: base, environment: input.environment, auth: credential };
    if (extensionCredential !== null) connection.token = extensionCredential;
    // The name belongs to the minted token.
    if (token && input.deviceName) connection.deviceName = oneLine(input.deviceName);
    connection.apps = (input.apps || []).map(function (entry) {
      return { id: entry.id, name: oneLine(entry.name) || entry.id, origins: entry.origins };
    });
    var connectionText = json(connection);
    if (new Blob([connectionText]).size > BLOCK_LIMIT) notes.push('connectNoteExtensionTooLarge');

    var mcpUrl = base + '/mcp';
    var mcpCli = 'claude mcp add --transport http bluepencil ' + sh(mcpUrl);
    var mcpServer = { type: 'http', url: mcpUrl };
    if (header !== null) {
      mcpCli += ' --header ' + sh(header.name + ': ' + header.value);
      mcpServer.headers = {};
      mcpServer.headers[header.name] = header.configValue;
    }

    var scriptTag = '<script src="' + attr(input.scriptSrc) + '"\n' +
      '        data-endpoint="' + attr(base) + '"\n' +
      '        data-environment="' + attr(input.environment) + '"' +
      (app === '' ? '' : '\n        data-app="' + attr(app) + '"') +
      '><\/script>';
    if (credential !== 'none' || input.oidc) notes.push('connectNoteScriptAuth');
    notes.push('connectNoteScriptCors');

    var initJs = 'import { init } from "@popoboxxo/bluepencil";\n' +
      'import { createHttpAdapter } from "@popoboxxo/bluepencil/adapters/http";\n\n' +
      'init({\n' +
      '  adapter: createHttpAdapter({\n' +
      '    endpoint: ' + js(base) + ',\n' +
      initHeaders +
      '  }),\n' +
      '  environment: ' + js(input.environment) + ',\n' +
      (app === '' ? '' : '  app: { name: ' + js(app) + ' },\n') +
      '  autoEnable: true,\n' +
      '});';

    var cli = 'curl -fsS' + curlHeader + ' -o ' + BUNDLE_FILE + ' ' + sh(base + '/bundle') +
      ' \\\n  && bluepencil inspect ' + BUNDLE_FILE;

    var instance = { id: instanceId(app), base: base };
    if (app !== '') {
      instance.app = app;
      // The federator reports identity_mismatch when this differs from the hub's --app.
      notes.push('connectNoteRegistryApp');
    }
    instance.mode = 'read';
    if (envName !== '') instance.auth = { env: envName };
    // The federator refuses a registry file that group or others can read (mode 0600).
    notes.push('connectNoteRegistryInsecure', 'connectNoteRegistryMode');

    var viewerUrl = null;
    var bookmarkletUrl = null;
    if (!input.viewer.enabled) {
      notes.push('connectNoteViewerDisabled');
    } else if (!input.viewer.origin) {
      notes.push('connectNoteViewerNoOrigin');
    } else {
      // The viewer serves the same base path on its own origin.
      var viewerBase = trimSlashes(input.viewer.origin) + trimSlashes(new URL(base).pathname);
      viewerUrl = viewerBase + '/viewer';
      bookmarkletUrl = viewerBase + '/viewer/bookmarklet.txt';
      notes.push('connectNoteBookmarkletSession');
    }

    return {
      extension: extension,
      connection: connectionText,
      mcpCli: mcpCli,
      mcpJson: json({ mcpServers: { bluepencil: mcpServer } }),
      scriptTag: scriptTag,
      initJs: initJs,
      cli: cli,
      registry: json({ schemaVersion: 1, instances: [instance] }),
      registryExport: envName === '' ? '' : 'export ' + envName + '=' + sh(placeholder),
      viewerUrl: viewerUrl,
      bookmarkletUrl: bookmarkletUrl,
      notes: notes
    };
  }

  return { baseFromAdminUrl: baseFromAdminUrl, sh: sh, attr: attr, blocks: blocks };
})();
`;
