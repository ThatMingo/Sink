import { SinkIconButton } from './primitives';

export function PhoneBackButton({
  onClick,
  label = 'Back',
}: {
  onClick: () => void;
  label?: string;
}) {
  return (
    <SinkIconButton
      className="sink-phone-back"
      icon="chevL"
      size="B"
      label={label}
      onClick={onClick}
    />
  );
}

export function PhoneModelListHeader({ backTo, onBack }: { backTo: string; onBack: () => void }) {
  return (
    <div className="sink-phone-model-list-title">
      <PhoneBackButton label={`Back to ${backTo}`} onClick={onBack} />
      <span>Model</span>
    </div>
  );
}
