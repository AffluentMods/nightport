// Shared 2.0 UI primitives (src/ui/). Every component uses the app's theme tokens and adapts to
// all themes (including light), compact density, 200% text, reduced motion and keyboard navigation.
// Existing app primitives (Menu, Select, ConfirmDialog, SettingsKit, Icon) are re-exported directly
// so builders never build duplicates.

export { Page, type PageProps } from './Page';
export { Section, type SectionProps } from './Section';
export { Card, type CardProps, type CardTone } from './Card';
export { Row, type RowProps } from './Row';
export { Button, type ButtonKind, type ButtonProps, type ButtonSize } from './Button';
export { ChoiceCard, type ChoiceCardProps } from './ChoiceCard';
export { Switch, type SwitchProps } from './Switch';
export { Segments, type SegmentOption, type SegmentsProps } from './Segments';
export { Field, TextArea, TextInput, type FieldProps, type TextAreaProps, type TextInputProps } from './Field';
export { SearchField, type SearchFieldProps } from './SearchField';
export { StateMark, Tag, type StateMarkProps, type TagProps, type TagTone, type WorkState } from './StateMark';
export { Fold, type FoldProps } from './Fold';
export { Dialog, type DialogProps } from './Dialog';
export {
  EmptyState,
  FailedState,
  LoadingState,
  type EmptyStateProps,
  type FailedStateProps,
  type LoadingStateProps,
} from './PageState';
export { Notice, type NoticeProps, type NoticeTone } from './Notice';

// Re-exports of existing app primitives (reuse, never duplicate).
export { Menu, useMenuPage, type MenuItem } from '../components/Menu';
export { Select } from '../components/Select';
export { ConfirmHost, confirmDialog, confirmDiscard, type ConfirmOptions } from '../components/ConfirmDialog';
export { AlwaysOn, SettingNote, SettingRow, SettingsGroup } from '../components/SettingsKit';
export { BrandMark, Icon, ModelIcon, type IconName, type ModelId } from '../components/Icon';
