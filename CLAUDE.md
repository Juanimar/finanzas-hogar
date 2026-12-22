# CLAUDE.md — Finanzas del Hogar (Juani & Mili)

App familiar que toma los avisos de Itaú desde Gmail, los clasifica y los muestra en una PWA. Uso personal: la usan dos personas, Juani (Android) y Mili (iPhone), que comparten el 100% de sus finanzas. Se habla en español rioplatense: la UI, los commits y los mensajes al usuario van en ese idioma.

## Arquitectura

```
Gmail (avisos Itaú + reenvío de Mili) ─┐
Estado de cuenta VISA (PDF por mail) ──┼─► Apps Script (diario 06:00 MVD) ──► Google Sheets (la base) ◄── PWA (GitHub Pages)
Push Itaú (Android, MacroDroid) ───────┘   doPost al instante │  └─ BCU (cotización USD)          ▲
                                                               │                                   │
Reporte "Posición" de Maiorano (PDF) ─────── se sube desde la app y se lee en el navegador ────────┘
```

Debilidades de escalabilidad y orden sugerido para atacarlas: `docs/arquitectura-escalabilidad.md`.

- **`src/core/`**: toda la lógica, en JS puro y con pruebas. Lo usan el script y la app. **Toda lógica nueva va acá, con su prueba.**
  - `parsers.js`: lee los mails de Itaú (consumo de crédito y débito, transferencias, pagos de tarjeta).
  - `html.js`: los mails de Itaú son **solo HTML**, así que hay que convertirlos con `htmlToText(getBody())`.
  - `classify.js`: orden de clasificación: cuenta conocida → regla exacta → regla "contiene" → pendiente. También `quienFor` y `applyToSimilar`.
  - `learn.js`: cuando alguien edita en la app se crea una regla exacta o una cuenta. `consolidate` agrupa reglas exactas que se parecen en reglas "contiene". El aprendizaje se acumula; la idea es que cada vez haya menos para revisar a mano.
  - `money.js`: cotización BCU por SOAP (moneda 2222, TCV) y montos en UYU y USD.
  - `pipeline.js`: mails → movimientos, con detección de duplicados (`dupKey`).
  - `aggregate.js`: totales del mes y del año, acumulado por día, top de comercios. **Ahorro** = lo depositado a la cuenta de inversión (categoría Ahorro/Inversión: todo lo ahorrado se pasa a dólares y se gira ahí); `controlAhorro` lo compara con ingresos − gastos **del mes anterior** (lo que sobra en un mes se gira al siguiente; `cierra` si la diferencia es ≤ 10% de esos ingresos); `acumulado` hace lo mismo de enero al mes, y el año compara el ahorro del año con dic. anterior–nov. `detalleIngresos` (por persona y categoría) y `detalleAhorro` alimentan las pantallas que se abren tocando las tarjetas Ingresos y Ahorro del Resumen. El valor de la cartera (Maiorano) se muestra aparte y nunca se suma al ahorro. El sueldo de Mili sale de la pestaña Balance; mes a mes puede no cerrar por desfasaje (lo de un mes se invierte al siguiente), en el año sí (ene–jul 2026: diferencia ~$ 12.000).
  - `balance.js`: `ingresosBalance` lee la pestaña **Balance** (Año · Mes · Monto · Persona, ingresos anotados a mano). Es la única fuente del sueldo de **Mili** (cobra en su cuenta 9089; Itaú no avisa créditos). De Juani solo toma los meses anteriores a 2026 (desde 2026 su sueldo entra por el estado de cuenta del banco). Un movimiento por persona y mes (`balance-<persona>-<AAAA-MM>`, fecha = último día del mes, Sueldo, `origen: balance`); si corrigen un monto en la planilla, el mantenimiento lo actualiza.
  - `legacy.js`: importa la pestaña vieja "Gastos Mensuales" (jul 2024 a dic 2025).
  - `inversiones.js`: sincroniza la pestaña "Inversiones" (depósitos en USD) como Ahorro/Inversión. También `depositosInversiones` y `balancesInversiones` (columna "Balance Maiorano") para la pantalla Inversión.
  - `maiorano.js`: `parseMaiorano(pdfRows(...))` lee el reporte "Posición de Inversión" de Maiorano: total, efectivo, tipo de cambio, tenencias, composición por tipo y cupones.
  - `rendimiento.js`: `xirr` (bisección), `resumenInversion` (aportado, ganancia, MWRR), `historialCartera` (une balances a mano y reportes subidos; el mismo día gana el reporte), `depositosCartera` (aportado = depósitos de la pestaña Inversiones + transferencias USD Ahorro/Inversión de Movimientos que no estén ahí, mismo monto ±3 días; la pestaña dejó de actualizarse a mano después del 5/10/2026) y `referenciasPlanilla` (tasas "Tasa de Retorno X:" de la pestaña Inversiones).
  - `pdf.js`: lector mínimo de PDF (FlateDecode con fflate, tokenizador secuencial de Tm/Td/Tj/BT). `pdfTextLines` para texto y `pdfRows` para tablas (agrupa celdas por altura). Ojo: los textos pueden contener "ET"/"BT" (FRANKLIN TEMPLETON, MARKET); no partir por esos operadores.
  - `estadoCuenta.js`: leen el PDF mensual del estado de cuenta VISA (mail de info-mail@itau.com.uy) y agregan lo que no llegó por aviso. Itaú **no manda aviso** de muchos consumos (Mercado Pago, Uber exterior, tarjeta 1013, seguro de vida). Reglas del cruce: ventana ±7 días, cuotas 2..N se ignoran (la 1/N se compara contra cuota×N), compra + "REDUC. IVA" = monto neto del aviso, varias líneas del mismo día pueden sumar un solo aviso (eBay, propinas). Probado contra los estados de cuenta reales de 2026; **no commitear PDFs reales** (el repo es público).
  - `estadoBanco.js`: estado de cuenta de la caja de ahorro (.xls de Itaú Link; Itaú no lo manda por mail). `parseEstadoBanco` (cuenta, moneda, líneas sin saldos) y `conciliarBanco`: una línea "ya estaba" si hay un movimiento de misma moneda y monto, ±3 días, mismo sentido (crédito ↔ ingreso), que no sea de tarjeta de crédito ni de otra cuenta; **no se compara el texto** (el banco dice "DEB. CAMBIOS…" donde el mail dice la transferencia al edificio). Lo de los últimos 2 días se deja para la próxima. Reglas propias del banco (`reglaBanco`): compra de dólares `DEB. CAMBIOSST` y pago de VISA = Movimiento interno; órdenes de pago recibidas `CRE. CAMBIOSOP` = Sueldo si son ≥ la mitad de la mayor del período (el sueldo de Juani llega así, de DEREMATE vía Citibank), si no Otros ingresos a revisar; créditos con "REINTEGRO" en la referencia, `TRASPASO DE…`, `CRE. CAMBIOSTOLC/TOKE/RECH` y `REDIVA` = **Reintegro** (grupo No es gasto); una cuenta de origen en Cuentas con categoría de ingreso manda (Old Christians = viáticos). **Decisión (15/12/2026):** los gastos compartidos se cargan divididos y lo que devuelven los amigos es Reintegro, que no suma como ingreso. Los ingresos (Sueldo, Otros ingresos) van a nombre del `titular` de la cuenta si está en Cuentas como propia; los reintegros siguen Compartido. El resto de los créditos entra como `Otros ingresos` pendiente (nunca como gasto); el resto de los débitos pasa por la clasificación normal. `origen: estado_banco`, ids `banco-<cuenta>-<fecha>-<monto>-<n>` (subir dos veces no duplica). La app lo lee con SheetJS (`xlsx` 0.18.5 de npm, cargado a demanda; cdn.sheetjs.com no está permitido desde el entorno de desarrollo). **No commitear estados de cuenta reales.**
  - `push.js`: notificaciones de la app de Itaú en el Android de Juani, reenviadas por MacroDroid a `doPost` (aplicación web del script, protegida con `PUSH_TOKEN` en Script Properties; menú "Configurar push de Android"). Entran al instante con `origen: push`; el mail posterior del mismo consumo se descarta en `pipeline.js` (misma tarjeta, monto y moneda, ±1 día). Formatos de push no reconocidos quedan en Log como `push_no_leido`. **Sin uso desde el 19/11/2026** (MacroDroid pasó a ser pago; se decidió no seguir: los consumos llegan igual por mail).
- **`apps-script/main.js`**: los puntos de entrada del script, como el menú "Finanzas", `procesarDiario` y `continuarReconstruccion`. Se empaqueta con esbuild en **`dist/Code.gs`**, que es un archivo generado y no se edita a mano. Las funciones globales se declaran en `ENTRY_POINTS` de `scripts/build-gas.mjs`.
- **`app/`**: PWA en Preact + Vite. Entra con Google Identity Services y habla directo con la API de Sheets (lee con UNFORMATTED_VALUE y escribe con RAW). Con `?demo=1` usa datos de ejemplo, sin login.
  - Pantallas (barra inferior): Resumen (selector Mes/Año) · Categorías (con sub-pestaña **Revisar** y contador de pendientes) · Movimientos (abajo: "Subir estado de cuenta del banco (.xls)") · Inversión.
  - Inversión: botón "Subir reporte de Maiorano (PDF)". El PDF se lee en el navegador (no se sube a ningún lado) y se guarda una fila por fecha en Posiciones. Muestra valor, ganancia sobre lo aportado, MWRR comparado con las tasas de la planilla, evolución, composición, instrumentos y cupones. No se guardan las credenciales del portal de Maiorano.
  - `app/src/config.js` tiene `ALLOWED_EMAILS` (Juani y Mili), el ID del cliente OAuth y el ID de la planilla.

## La planilla (base de datos)

ID: `1jyPGemEDElKxN4lxUPTmoHLAXvkbf249idA_bsWw9HI` ("Finanzas Juani-Mili"). Las columnas de cada pestaña están en `src/core/schema.js`.

| Pestaña | Contenido |
|---|---|
| Movimientos | Un movimiento por fila. `parte` (última columna) = fracción propia de un gasto dividido; vacía = todo. Los montos del banco no se tocan: todo total usa `efectivo()` de `money.js`. `origen`: gmail / push / estado_cuenta / estado_banco / historico / manual. `clasificado_por`: cuenta / regla_exacta / regla_contiene / manual / lote / pendiente |
| Reglas | `exacta` o `contiene` (por palabra entera sobre el comercio normalizado) |
| Cuentas | Tarjetas y cuentas propias (`tarjeta_propia`, `propia_interna`, `propia_ahorro`) y cuentas de terceros con nombre y categoría |
| Categorías | Grupos: Fijos, Variables, No es gasto, Ingresos |
| Cotizaciones | Caché del BCU |
| Log | Eventos del script. Se revisa para saber si "corrió bien" |
| Posiciones | Foto de la cartera de Maiorano por fecha: `total_usd`, `efectivo_usd`, `detalle` (JSON con composición, tenencias, cupones y tipo de cambio), `origen` |
| Gastos Mensuales | Pestaña vieja del usuario. **Solo lectura** |
| Balance | Pestaña del usuario: ingresos por persona y mes (A:D) y su propio resumen. **Solo lectura**; el mantenimiento diario la lee (`syncBalance`) |
| Inversiones | Pestaña del usuario (depósitos, "Balance Maiorano", tasas MWRR). La app la lee (`A1:L300`, valores formateados). **Única escritura permitida:** el mantenimiento diario (`escribirDepositosInversiones`) inserta las transferencias USD Ahorro/Inversión que falten en la tabla de depósitos, después del último depósito, copiando fórmulas y formato de esa fila (pedido de Juani, 15/12/2026). Además, al subir un reporte de Maiorano la app actualiza la **fila de balance** de esa tabla (fecha en C y valor en F, `balanceParaActualizar`) si el reporte es más nuevo, para que la MWRR de la planilla y la de la app coincidan. No tocar otras celdas |

## Comandos

```bash
npm test                 # vitest (core y app)
npm run build:gas        # genera dist/Code.gs y dist/appsscript.json
npm run deploy:gas       # build y clasp push al proyecto de Apps Script
npm run dev              # app local (abrir con ?demo=1)
npm run build:app        # build de la PWA
```

## Cómo publicar

- **App:** al hacer push a `main`, GitHub Actions (`.github/workflows/pages.yml`) la publica en https://juanimar.github.io/finanzas-hogar/. Los usuarios tienen que cerrar y reabrir la app para ver la versión nueva.
- **Script:** `npm run deploy:gas`. **Hoy `clasp` no tiene login:** se publicó pegando `dist/Code.gs` en el editor (Monaco `pushEditOperations` + "Guardar proyecto en Drive"), verificando antes el SHA-256 contra el archivo commiteado. Hasta hacer `clasp login`, ese es el camino. Antes hay que hacer, una sola vez: `npm i -g @google/clasp`, `clasp login` con la cuenta de Juani y activar la "API de Google Apps Script" en https://script.google.com/home/usersettings. El ID del proyecto está en `.clasp.json`, y `clasp push` reemplaza todos los archivos del proyecto con los de `dist/`. **Commitear siempre `dist/Code.gs`** junto con el cambio.

## Decisiones tomadas (no reabrir sin preguntar)

- Sin IA en la clasificación del MVP: se usan reglas acumulativas. Activarla más adelante queda a decisión del usuario, y la clave de API la carga él, nunca por chat.
- Lectura de Gmail una vez por día. Los ingresos no llegan por mail y se cargan a mano en la app (+ → Ingreso).
- Moneda: se guarda la original más la conversión con el BCU del día. La UI tiene un selector UYU/USD.
- Las compras con tarjeta cuentan en la fecha de compra.
- "Quién": Compartido por defecto; las tarjetas propias de Mili van como Mili.
- Circuito del dólar: los pesos que van a la cuenta OCA Blue de Mili son internos; el giro a la cuenta BROU de inversión es Ahorro/Inversión (los números están en la pestaña Cuentas, no en el repo: el repo es público).
- Midinero = pago a la empleada doméstica (Servicio doméstico).
- Débito **4590** = tarjeta de **Itaú Alimentación** de Juani (caja de ahorro IA 3246327): sus compras entran por mail. El beneficio se carga como ingreso fijo: +$ 8.200/mes (Itaú) y +$ 5.400/mes (Mercado Pago, cuyas compras no llegan por ningún lado: se carga también −$ 5.400/mes en Supermercado). Ids `fijo-alim-itau-<AAAA-MM>`, `fijo-alim-mp-<AAAA-MM>`, `fijo-alim-mp-gasto-<AAAA-MM>`; cargados ene–dic 2026 (23/12/2026). Para 2027 falta automatizarlo (ingresos fijos).
- Los mails de Mili llegan reenviados por un filtro de Gmail hacia la cuenta de Juani. El reenvío conserva el `From` de Itaú.

## Pendientes conocidos

Ver el doc de estado en el Project de claude.ai ("estado-mvp") y `docs/arquitectura-escalabilidad.md`. Principalmente:
- Escrituras parciales con control por `modificado` (hoy app y script pisan filas completas).
- Aviso en la app cuando algo deja de entrar (formatos de Itaú, push mal configurado).
- `clasp login` + publicación automática del script.
- Filtros en Movimientos y renovación de sesión sin volver a entrar.

## Convenciones

- TDD para la lógica en `src/core`: primero la prueba que falla.
- Commits en español, con el formato `feat(app): …` / `fix(core): …`.
- Colores de gráficos: paleta categórica validada (`#2a78d6, #eb6834, #1baf7a, #eda100, #e87ba4`) más gris `#b9bdb9` para "Resto".
