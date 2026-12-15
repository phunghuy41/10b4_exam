import type {
  MusicTrack,
  Question,
  QuestionReport,
  StudyDocument,
  Subject,
  Topic,
} from '../src/types/index';

export interface SeedDatabase {
  subjects: Subject[];
  topics: Topic[];
  documents: StudyDocument[];
  questions: Question[];
  reports: QuestionReport[];
  musicTracks: MusicTrack[];
}

/**
 * Khởi tạo dữ liệu ban đầu hoàn toàn sạch:
 * Tuyệt đối KHÔNG tạo sẵn môn học, đề cương, chương học hay câu hỏi giả.
 * Chỉ những môn học và đề cương do Quản trị viên tạo/tải lên mới hiển thị.
 */
export function createInitialSeedData(): SeedDatabase {
  const now = new Date().toISOString();

  const subjects: Subject[] = [];
  const topics: Topic[] = [];
  const documents: StudyDocument[] = [];
  const questions: Question[] = [];
  const reports: QuestionReport[] = [];

  const musicTracks: MusicTrack[] = [
    {
      id: 'track-coastal-rain',
      title: 'Mưa nhẹ vịnh Hạ Long',
      artist: 'Âm thanh nền học tập',
      coverUrl: '/src/assets/images/cover_coastal_rain_1796996689448.jpg',
      audioUrl: 'synth:coastal_rain',
      durationSec: 240,
      isBuiltIn: true,
      createdAt: now,
    },
    {
      id: 'track-midnight-desk',
      title: 'Đèn bàn khuya ôn thi',
      artist: 'Âm thanh nền học tập',
      coverUrl: '/src/assets/images/cover_midnight_desk_1796996690980.jpg',
      audioUrl: 'synth:midnight_desk',
      durationSec: 240,
      isBuiltIn: true,
      createdAt: now,
    },
    {
      id: 'track-morning-breeze',
      title: 'Nắng sớm thư viện Hòn Gai',
      artist: 'Âm thanh nền học tập',
      coverUrl: '/src/assets/images/cover_morning_breeze_1796996689755.jpg',
      audioUrl: 'synth:morning_breeze',
      durationSec: 240,
      isBuiltIn: true,
      createdAt: now,
    },
  ];

  return {
    subjects,
    topics,
    documents,
    questions,
    reports,
    musicTracks,
  };
}
