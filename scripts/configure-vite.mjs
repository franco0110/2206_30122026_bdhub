import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

const appDirectory = process.env.APP_DIR || '/var/www/html';
const configPath = path.join(appDirectory, 'vite.config.ts');
const require = createRequire(path.join(appDirectory, 'package.json'));
const ts = require('typescript');

let source = await readFile(configPath, 'utf8');
const appPort = process.env.APP_PORT || '8080';
const vitePort = process.env.VITE_PORT || '5173';
const viteOrigin = `http://localhost:${vitePort}`;

function localAppOrigin() {
    const fallback = `http://localhost:${appPort}`;

    try {
        const configured = new URL(process.env.APP_URL || fallback);
        const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(
            configured.hostname,
        );

        return isLocalHost ? configured.origin : fallback;
    } catch {
        return fallback;
    }
}

const appOrigin = localAppOrigin();

function parse() {
    const file = ts.createSourceFile(
        configPath,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
    let configObject;

    function visit(node) {
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === 'defineConfig' &&
            node.arguments.length > 0 &&
            ts.isObjectLiteralExpression(node.arguments[0])
        ) {
            configObject = node.arguments[0];
            return;
        }

        ts.forEachChild(node, visit);
    }

    visit(file);

    if (!configObject) {
        throw new Error(`Cannot configure Vite: no defineConfig object found in ${configPath}.`);
    }

    return { file, configObject };
}

function propertyName(property) {
    if (!property.name) return undefined;
    if (ts.isIdentifier(property.name)) return property.name.text;
    if (ts.isStringLiteral(property.name)) return property.name.text;
    return undefined;
}

function findProperty(objectLiteral, name) {
    return objectLiteral.properties.find(
        (property) => propertyName(property) === name,
    );
}

function lineIndent(position) {
    const lineStart = source.lastIndexOf('\n', position - 1) + 1;
    return source.slice(lineStart, position).match(/^[\t ]*/)?.[0] ?? '';
}

function insertProperty(objectLiteral, propertyText) {
    const closePosition = objectLiteral.end - 1;
    const closeLineStart = source.lastIndexOf('\n', closePosition - 1) + 1;
    const closePrefix = source.slice(closeLineStart, closePosition);
    const lastProperty = objectLiteral.properties.at(-1);
    const trailingComma = lastProperty
        ? /^\s*,/.test(source.slice(lastProperty.end, closePosition))
        : false;

    if (closePrefix.trim() === '') {
        const propertyIndent = `${closePrefix}    `;
        const comma = lastProperty && !trailingComma ? ',' : '';

        source =
            source.slice(0, closeLineStart) +
            `${comma}${propertyIndent}${propertyText},\n` +
            source.slice(closeLineStart);
        return;
    }

    const openingPosition = source.indexOf('{', objectLiteral.getStart());
    const parentIndent = lineIndent(openingPosition);
    const propertyIndent = `${parentIndent}    `;
    const comma = lastProperty && !trailingComma ? ',' : '';

    source =
        source.slice(0, closePosition) +
        `${comma}\n${propertyIndent}${propertyText},\n${parentIndent}` +
        source.slice(closePosition);
}

function replaceInitializer(file, property, value) {
    if (!ts.isPropertyAssignment(property)) {
        throw new Error('Cannot configure Vite: expected an object property assignment.');
    }

    source =
        source.slice(0, property.initializer.getStart(file)) +
        value +
        source.slice(property.initializer.getEnd());
}

function ensureStringProperty(objectLiteral, name, value) {
    const { file } = parse();
    const property = findProperty(objectLiteral, name);

    if (!property) {
        insertProperty(objectLiteral, `${name}: ${JSON.stringify(value)}`);
        return;
    }

    if (
        ts.isPropertyAssignment(property) &&
        ts.isStringLiteral(property.initializer) &&
        property.initializer.text === value
    ) {
        return;
    }

    replaceInitializer(file, property, JSON.stringify(value));
}

let { configObject } = parse();
let serverProperty = findProperty(configObject, 'server');

if (!serverProperty) {
    insertProperty(
        configObject,
        `server: { origin: ${JSON.stringify(viteOrigin)}, cors: { origin: ${JSON.stringify(appOrigin)} } }`,
    );
    ({ configObject } = parse());
    serverProperty = findProperty(configObject, 'server');
}

if (!ts.isPropertyAssignment(serverProperty) || !ts.isObjectLiteralExpression(serverProperty.initializer)) {
    throw new Error("Cannot configure Vite: 'server' must be an object literal.");
}

let serverObject = serverProperty.initializer;
ensureStringProperty(serverObject, 'origin', viteOrigin);

({ configObject } = parse());
serverProperty = findProperty(configObject, 'server');
serverObject = serverProperty.initializer;
let corsProperty = findProperty(serverObject, 'cors');

if (!corsProperty) {
    insertProperty(
        serverObject,
        `cors: {\n                origin: ${JSON.stringify(appOrigin)},\n            }`,
    );
} else if (
    ts.isPropertyAssignment(corsProperty) &&
    ts.isObjectLiteralExpression(corsProperty.initializer)
) {
    ensureStringProperty(corsProperty.initializer, 'origin', appOrigin);
} else {
    throw new Error("Cannot configure Vite: 'server.cors' must be an object literal.");
}

if (source !== (await readFile(configPath, 'utf8'))) {
    await writeFile(configPath, source);
}

console.log(`Configured Vite browser origin ${viteOrigin} and app CORS origin ${appOrigin}.`);
