import { useState, useRef, useCallback } from 'react';

const API_BASE = 'http://localhost:3001/api';

interface ActionItem {
  id: string;
  text: string;
  assignee: string;
  dueDate: string;
  status: 'open' | 'in-progress' | 'done';
}

interface MeetingNoteProps {
  partnerId: string;
  partnerName: string;
  onSaved?: () => void;
}

export default function MeetingNoteEditor({ partnerId, partnerName, onSaved }: MeetingNoteProps) {
  const [notes, setNotes] = useState('');
  const [meetingType, setMeetingType] = useState<string>('meeting');
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Handle image paste
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = (ev) => {
          const base64 = ev.target?.result as string;
          setImages(prev => [...prev, base64]);
        };
        reader.readAsDataURL(file);
      }
    }
  }, []);

  // Handle image drag & drop
  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const files = e.dataTransfer?.files;
    if (!files) return;
    for (const file of files) {
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onload = (ev) => {
          const base64 = ev.target?.result as string;
          setImages(prev => [...prev, base64]);
        };
        reader.readAsDataURL(file);
      }
    }
  }, []);

  const addActionItem = () => {
    setActionItems(prev => [...prev, {
      id: crypto.randomUUID(),
      text: '',
      assignee: '',
      dueDate: '',
      status: 'open',
    }]);
  };

  const updateActionItem = (id: string, field: keyof ActionItem, value: string) => {
    setActionItems(prev => prev.map(a => a.id === id ? { ...a, [field]: value } : a));
  };

  const removeActionItem = (id: string) => {
    setActionItems(prev => prev.filter(a => a.id !== id));
  };

  const removeImage = (index: number) => {
    setImages(prev => prev.filter((_, i) => i !== index));
  };

  const save = async () => {
    setSaving(true);
    try {
      const interaction = {
        partnerId,
        partnerName,
        type: meetingType,
        date: new Date().toISOString(),
        notes,
        actionItems: actionItems.filter(a => a.text.trim()),
        images,
      };
      const res = await fetch(`${API_BASE}/interactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(interaction),
      });
      if (!res.ok) throw new Error(`Save failed: ${res.status}`);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      onSaved?.();
    } catch (err) {
      alert(`Failed to save: ${err}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">📝 Meeting Notes — {partnerName}</h3>
        <select
          value={meetingType}
          onChange={(e) => setMeetingType(e.target.value)}
          className="text-sm border border-gray-300 rounded px-2 py-1"
        >
          <option value="meeting">Meeting</option>
          <option value="email">Email</option>
          <option value="chat">Chat</option>
          <option value="in-person">In-Person</option>
          <option value="other">Other</option>
        </select>
      </div>

      {/* Notes textarea with paste/drop support */}
      <div
        onDrop={handleDrop}
        onDragOver={(e) => e.preventDefault()}
        className="relative"
      >
        <textarea
          ref={textareaRef}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onPaste={handlePaste}
          placeholder="Type your meeting notes here... You can also paste or drag images."
          className="w-full h-48 px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none resize-y text-sm"
        />
        <div className="absolute bottom-2 right-2 text-xs text-gray-400">
          📎 Paste or drag images
        </div>
      </div>

      {/* Pasted images */}
      {images.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium text-gray-600">Attached Images ({images.length})</h4>
          <div className="flex flex-wrap gap-3">
            {images.map((img, i) => (
              <div key={i} className="relative group">
                <img
                  src={img}
                  alt={`Attachment ${i + 1}`}
                  className="w-32 h-24 object-cover rounded border border-gray-200"
                />
                <button
                  onClick={() => removeImage(i)}
                  className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-5 h-5 text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action items */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-medium text-gray-600">Action Items</h4>
          <button
            onClick={addActionItem}
            className="text-sm text-blue-600 hover:text-blue-700"
          >
            + Add action item
          </button>
        </div>
        {actionItems.map((item) => (
          <div key={item.id} className="flex items-center gap-2">
            <input
              type="text"
              value={item.text}
              onChange={(e) => updateActionItem(item.id, 'text', e.target.value)}
              placeholder="Action item..."
              className="flex-1 px-3 py-1.5 border border-gray-300 rounded text-sm"
            />
            <input
              type="text"
              value={item.assignee}
              onChange={(e) => updateActionItem(item.id, 'assignee', e.target.value)}
              placeholder="Assignee"
              className="w-32 px-3 py-1.5 border border-gray-300 rounded text-sm"
            />
            <input
              type="date"
              value={item.dueDate}
              onChange={(e) => updateActionItem(item.id, 'dueDate', e.target.value)}
              className="w-36 px-3 py-1.5 border border-gray-300 rounded text-sm"
            />
            <select
              value={item.status}
              onChange={(e) => updateActionItem(item.id, 'status', e.target.value)}
              className="w-28 px-2 py-1.5 border border-gray-300 rounded text-sm"
            >
              <option value="open">Open</option>
              <option value="in-progress">In Progress</option>
              <option value="done">Done</option>
            </select>
            <button
              onClick={() => removeActionItem(item.id)}
              className="text-red-400 hover:text-red-600 text-sm"
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* Save button */}
      <div className="flex items-center gap-3 pt-2">
        <button
          onClick={save}
          disabled={saving || !notes.trim()}
          className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 font-medium text-sm"
        >
          {saving ? 'Saving...' : 'Save Meeting Note'}
        </button>
        {saved && <span className="text-green-600 text-sm">✓ Saved successfully!</span>}
      </div>
    </div>
  );
}
