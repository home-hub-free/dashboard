---
title: Copy — Home Hub Dashboard
summary: The dashboard's language rule (everything the family reads is Mexican Spanish) and the fixed glossary every screen uses, so one idea has one name.
status: LIVE
owner: dashboard
updated: 2026-11-28
tags: [dashboard, copy, spanish, glossary]
---

# Copy

## Rule

Everything a person reads or hears in the dashboard is **Mexican Spanish**: labels, buttons,
hints, placeholders, toasts, error messages, `title` and `aria-label` attributes, empty states.
Code, comments, console logs, CSS classes, ids, data keys and the dev-only `/ui-kit.html` page
stay English. Ruling (David): the app must be usable by Olivia, who is not fluent
in English.

## Voice

- `tú`, never `usted`. Short. Sentence case («Agregar cuarto», not «Agregar Cuarto»).
- Say what is true in the house, in the words the family uses out loud. No system words
  (zona, entidad, canal, sensor(…), valor).
- A button names what happens («Apagar todo»). A status names what is («Encendida · 60%»).
- No exclamation marks, no greetings, no emoji.
- Dates and times format with the `es-MX` locale, passed explicitly (never `[]` or `undefined`).

## Glossary

One idea, one word. Use exactly these.

| Idea | Spanish | Never |
|---|---|---|
| The assistant | **Catalina** | asistente (as a name) |
| Home (nav) | Casa | Inicio, Home |
| Automations (nav + noun) | Rutinas · una rutina | Automatizaciones, efectos, reglas |
| Agenda | Agenda | Calendario |
| Settings | Ajustes | Configuración |
| The set-up tab (Listas + Rutinas + Ajustes) | Más | Menú |
| A member's card of how they prefer Catalina to answer | Perfiles · un perfil · lo que se notó · quitar | Preferencias, datos |
| A household list · an item on it | Listas · una lista · una cosa · apuntar / quitar | Notas, ítems, elementos, agregar |
| Room / zone | cuarto | zona, habitación |
| No room | Sin cuarto | Sin asignar |
| Device | dispositivo | equipo, nodo |
| Light | luz | foco (as a category) |
| Speaker (voice satellite) | bocina | satélite, altavoz |
| Camera | cámara | |
| Evaporative cooler | aire (the device's own name wins) | cooler |
| Printer | impresora | |
| Presence: someone there | Hay alguien | Detectado, Activo |
| Presence: nobody | No hay nadie (a camera with nobody in view: «Nadie a la vista») | Vacío (needs the room's gender), Libre, Inactivo |
| On / off (state) | Encendida/o · Apagada/o (agree with the noun) | On, Off |
| Turn on / off (action) | Encender · Apagar | Prender (voice says it; the screen does not) |
| All off | Apagar todo | |
| Lights headline | «Todas las luces apagadas» · «1 luz encendida» · «N luces encendidas» | |
| Brightness | Brillo | Valor |
| Volume · microphone | Volumen · Micrófono | Mic |
| Fan · water pump | Ventilador · Bomba de agua | |
| Target temperature | Temperatura deseada | objetivo, target |
| Idle (cooler) | En reposo | |
| Mode auto / manual | Automático · Manual | |
| Manual lock hint | «Manual: ignora las rutinas hasta que lo regreses a Automático» | |
| Pin to top of Home | Fijar arriba en Inicio | |
| Advanced | Avanzado | |
| Privacy (camera) | Privacidad | |
| Offline (device) | Sin conexión | offline |
| Connected · syncing · reconnect | Conectado · Sincronizando… · Reconectar | |
| Hub offline banner | «Sin conexión con la casa. Reconectando…» | |
| Save · cancel | Guardar · Cancelar | |
| Add · edit | Agregar · Editar | Añadir |
| Delete (gone for good) · remove (from a list) | Eliminar · Quitar | Borrar |
| Sign in · sign out | Iniciar sesión · Cerrar sesión | |
| Username · password | Usuario · Contraseña | |
| Household members | Familia · integrante | miembros |
| Guests | Invitados | |
| Voice ID · Face ID | Reconocimiento de voz · Reconocimiento facial | |
| Enroll | Registrar («Registrar mi voz») | Enrolar |
| Forget (a voice/face/person) | Olvidar | |
| Event · reminder | Evento · Recordatorio | |
| Today · tomorrow | Hoy · Mañana | |
| Repeat | Nunca · Diario · Entre semana · Semanal · Mensual · Anual | |
| Remind | Sin aviso · Al empezar · 15 min antes · … | Silencioso |
| Everyone | Todos | |
| Search | Buscar | |
| Sleep sounds | Sonidos para dormir | |
| Timer | Temporizador | |
| Printing · pause · resume · cancel print | Imprimiendo · Pausar · Reanudar · Cancelar impresión | |
| Layer · elapsed · left · total | Capa · Transcurrido · Faltan · Total estimado | |
| Patterns noticed | Hábitos que noté | |
| Automate · dismiss | Crear rutina · Descartar | |

## Rutinas as sentences

A rutina is shown as one sentence a person could say, trigger first:

- «Cuando no hay nadie en la cocina, apagar Luz cocina.»
- «Cuando hay alguien en la sala, poner Luz sala al 80% (de 10:00 a 20:00).»
- «A las 7:00, encender Aire oficina (entre semana).»
- «Cuando la temperatura en la oficina sube de 28°, encender el ventilador de Aire oficina.»

Never `sensor(X)`, never `sets (brightness)`, never «activo/inactivo» for presence. When a
device and a sensor share a name, say what each one is («la luz Cocina», «el cuarto cocina»).

The builder's steps are **Cuando** · **Hacer** · **Solo si** (opcional) · **Revisar y guardar**.
