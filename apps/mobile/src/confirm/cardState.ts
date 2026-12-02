/** Подпись состояния карточки подтверждения (экраны 08 и 10): почему подписать уже нельзя. */
export function cardStateText(s: string): string {
  switch (s) {
    case 'expired':
      return 'Срок карточки истёк — в банке ничего не создано';
    case 'declined':
      return 'Отказ — в банке ничего не создано';
    case 'superseded':
      return 'Карточка заменена новой';
    case 'submitting':
      return 'Отправляю с вашей подписью…';
    case 'signed':
      return 'Подписано и отправлено';
    case 'failed':
      return 'Отправка оборвалась — см. сообщение в чате';
    default:
      return '';
  }
}
