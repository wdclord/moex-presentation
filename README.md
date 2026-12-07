<div align="center">

<img src="docs/readme/deck.gif" alt="Презентация, собранная скиллом: обложка, предложение, число, сравнение, процесс, таблица, роадмэп, запрос решения" width="100%">

# MOEX Presentation

**Скилл для ИИ-агентов: из старых слайдов, текста или заметок —<br>презентация в стиле Московской биржи. Один HTML-файл, открывается в браузере.**

![Claude Code](https://img.shields.io/badge/Claude_Code-%D1%81%D0%BA%D0%B8%D0%BB%D0%BB-ff0508?style=flat-square&labelColor=33373b) ![Codex](https://img.shields.io/badge/Codex-%D1%81%D0%BA%D0%B8%D0%BB%D0%BB-ff0508?style=flat-square&labelColor=33373b) ![Версия 1.0.0](https://img.shields.io/badge/%D0%B2%D0%B5%D1%80%D1%81%D0%B8%D1%8F-1.0.0-62676b?style=flat-square&labelColor=33373b) ![Лицензия MIT](https://img.shields.io/badge/%D0%BB%D0%B8%D1%86%D0%B5%D0%BD%D0%B7%D0%B8%D1%8F-MIT-62676b?style=flat-square&labelColor=33373b)

</div>

## Установка

Отправьте агенту — Claude Code, Codex или другому с доступом к файлам и командам:

```text
Установи скилл moex-presentation: возьми папку skills/moex-presentation из репозитория
https://github.com/wdclord/moex-presentation и положи её в свою папку скиллов.
Затем запусти в ней node scripts/doctor.mjs и выполни то, что он попросит.
```

Нужны Node.js 20+ и Chrome или Edge. Скилл — это папка [`skills/moex-presentation`](skills/moex-presentation). Ручная установка — в [руководстве](docs/getting-started.md#установка).

## Первый запрос

Есть готовая презентация:

```text
Используй скилл moex-presentation и переделай приложенную презентацию.
```

Есть только текст или заметки:

```text
Используй скилл moex-presentation и сделай презентацию из приложенного текста.
```

Агент вернёт HTML-файл и картинки слайдов. Точечная правка, ревью — [другие запросы](docs/getting-started.md#запросы).

## Управление

Презентация открывается в обычном браузере на компьютере, без сети и установки.

| Действие | Как |
| --- | --- |
| Листать | <kbd>→</kbd> <kbd>←</kbd>, <kbd>Пробел</kbd>, <kbd>PageDown</kbd> <kbd>PageUp</kbd> или колёсико мыши |
| В начало и в конец | <kbd>Home</kbd> <kbd>End</kbd> |
| К любому слайду | Клик по сегменту полосы внизу |
| На весь экран | <kbd>F</kbd>; выйти — <kbd>F</kbd> или <kbd>Esc</kbd> |
| Сохранить PDF | <kbd>Ctrl</kbd>+<kbd>P</kbd> (на Mac <kbd>⌘</kbd>+<kbd>P</kbd>): один слайд на страницу |

## Что получается

<p>
  <a href="skills/moex-presentation/assets/examples/complex-01-roadmap.png"><img src="skills/moex-presentation/assets/examples/complex-01-roadmap.png" alt="Роадмэп: четыре потока и две точки решения" width="32.5%"></a>
  <a href="skills/moex-presentation/assets/examples/complex-11-scenarios.png"><img src="skills/moex-presentation/assets/examples/complex-11-scenarios.png" alt="Сравнение трёх сценариев" width="32.5%"></a>
  <a href="skills/moex-presentation/assets/examples/complex-09-flow.png"><img src="skills/moex-presentation/assets/examples/complex-09-flow.png" alt="Поток заявок: где возникает очередь" width="32.5%"></a>
</p>

- **Бережёт смысл.** Числа, формулировки и оговорки остаются как в источнике.
- **Компонует под содержание.** Сравнению — сравнение, процессу — процесс, числу — число; шаблона «заголовок и три буллита» нет.
- **Проверяет себя.** Агент рендерит каждый слайд в браузере и исправляет дефекты до сдачи.
- **Не делает PPTX.** Результат — HTML и PDF для настольного браузера.

Все 30 примеров: [базовые композиции](skills/moex-presentation/references/visual-language.md), [сложные слайды](skills/moex-presentation/references/complex-slides.md), [рамочная система из брендбука](skills/moex-presentation/references/frame-system.md).

---

[Руководство](docs/getting-started.md) · [Инструкция агенту](skills/moex-presentation/SKILL.md) · [Разработка](.github/CONTRIBUTING.md) · [История изменений](CHANGELOG.md) · [Лицензия MIT](LICENSE) · [Товарные знаки](skills/moex-presentation/NOTICE.md)
